import { describe, expect, it } from "vitest";
import { parseStatement } from "../parse.ts";
import { type KlarnaAuszahlung, type KlarnaZeile, klarnaAuszahlung, klarnaBewegungen, klarnaClient } from "./klarna.ts";
import { pspLieferung } from "./psp-lieferung.ts";

/*
 * Aufbau, Spalten und Vorzeichen nach https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/ und
 * https://docs.klarna.com/api/settlements/, Beträge, Kennungen und Namen erfunden
 */

const TAG = "2026-05-12T00:00:00.000Z";
const zeile = (art: string, betrag: number, mehr: Partial<KlarnaZeile> = {}): KlarnaZeile => ({
  ...{ art, einzelart: "", betrag, steuer: null, bestellung: "", nummer: "", zeit: "2026-05-02T08:00:00.000Z" },
  ...mehr,
});
const auszahlung = (betrag: number, zeilen: KlarnaZeile[], mehr: Partial<KlarnaAuszahlung> = {}): KlarnaAuszahlung => ({
  ...{ referenz: "R1", haendler: "K1", zeit: TAG, waehrung: "EUR", abrechnung: "NET", auszahlung: betrag, steuer: 0, steuerErstattung: 0 },
  ...{ einbehalten: 0, freigegeben: 0, verrechnet: 0, kopfsumme: null, zeilen },
  ...mehr,
});
const betraege = (a: KlarnaAuszahlung) => {
  const g = klarnaAuszahlung(a);
  return "bewegungen" in g ? g.bewegungen.map((b) => [b.kind, b.betrag, b.gebuehr]) : g;
};
const summe = (a: KlarnaAuszahlung) => {
  const g = klarnaAuszahlung(a);
  return "bewegungen" in g ? g.bewegungen.reduce((s, b) => s + b.betrag + b.gebuehr, 0) : null;
};

const verkauf = { bestellung: "o1", nummer: "B-1001" };

describe("Auszahlung von Klarna", () => {
  it("fasst feste und prozentuale Gebühr samt Umsatzsteuer am Verkauf zusammen und führt das Guthaben auf null", () => {
    const a = auszahlung(9_403, [
      zeile("SALE", 10_000, verkauf),
      zeile("FEE", 299, { ...verkauf, einzelart: "PURCHASE_FEE_PERCENTAGE", steuer: 57 }),
      zeile("FEE", 35, { ...verkauf, einzelart: "PURCHASE_FEE_FIXED", steuer: 6 }),
      zeile("FEE", 168, { einzelart: "SERVICING_FEE", steuer: 32 }),
    ]);
    expect(betraege(a)).toEqual([
      ["payment", 10_000, -397],
      ["fee", -200, 0],
      ["payout", -9_403, 0],
    ]);
    expect(summe(a)).toBe(0);
  });

  it("nimmt die Umsatzsteuer aus der Summe, wenn der Bericht sie nicht je Gebühr nennt", () => {
    const a = auszahlung(9_643, [zeile("SALE", 10_000, verkauf), zeile("FEE", 300, verkauf)], { steuer: 57 });
    expect(betraege(a)).toEqual([
      ["payment", 10_000, -300],
      ["fee", -57, 0],
      ["payout", -9_643, 0],
    ]);
  });

  it("trennt Erstattung, Rückbelastung und erstattete Gebühr", () => {
    const a = auszahlung(3_200, [
      zeile("SALE", 10_000, verkauf),
      zeile("RETURN", 2_000, { ...verkauf, zeit: "2026-05-05T08:00:00.000Z" }),
      zeile("REVERSAL", 5_000, { bestellung: "o2" }),
      zeile("FEE_REFUND", 200, { ...verkauf, einzelart: "DISPUTE_FEE_REFUND" }),
    ]);
    expect(betraege(a)).toEqual([
      ["payment", 10_000, 0],
      ["refund", -2_000, 0],
      ["chargeback", -5_000, 0],
      ["fee", 200, 0],
      ["payout", -3_200, 0],
    ]);
  });

  it("lässt einbehaltenes Geld im Guthaben stehen und gibt es mit der Freigabe wieder heraus", () => {
    const einbehalt = auszahlung(8_000, [zeile("SALE", 10_000, verkauf), zeile("HOLDBACK", 2_000)], { einbehalten: 2_000 });
    const freigabe = auszahlung(2_000, [zeile("RELEASE", 2_000)], { referenz: "R2", freigegeben: 2_000 });
    expect([summe(einbehalt), summe(freigabe)]).toEqual([2_000, -2_000]);
    const { hinweise, unklar } = klarnaBewegungen([einbehalt, freigabe]);
    expect(unklar).toEqual([]);
    expect(hinweise.map((h) => h.replaceAll("\u00a0", " "))).toEqual([
      "Klarna behält aus der Auszahlung R1 20,00 € ein. Der Betrag bleibt im Guthaben stehen.",
      "Klarna zahlt mit R2 20,00 € aus, die vorher einbehalten waren.",
    ]);
  });

  it("lässt ein Minus stehen, bis Klarna es mit der nächsten Auszahlung verrechnet", () => {
    const minus = auszahlung(0, [zeile("RETURN", 1_500, verkauf)], { kopfsumme: -1_500 });
    const danach = auszahlung(2_500, [zeile("SALE", 4_000, { bestellung: "o3" })], { referenz: "R2", verrechnet: 1_500 });
    expect(betraege(minus)).toEqual([["refund", -1_500, 0]]);
    expect(summe(minus)! + summe(danach)!).toBe(0);
  });

  it("nimmt eine Abrechnung ohne Auszahlung nur, wenn die Bewegungen die Zusammenfassung ergeben", () => {
    const zeilen = [zeile("RETURN", 5_000, verkauf), zeile("CORRECTION", 1_000)];
    // Die Korrektur mindert hier die Schuld nicht, sie erhöht sie
    expect(betraege(auszahlung(0, zeilen, { kopfsumme: -6_000 }))).toContainEqual(["adjustment", -1_000, 0]);
    expect(betraege(auszahlung(0, zeilen, { kopfsumme: -5_000 }))).toHaveProperty("grund");
    expect(betraege(auszahlung(0, zeilen))).toHaveProperty("grund", expect.stringContaining("nennt keine Summen"));
  });

  it("liest 12.000 Verkäufe mit Gebühr ohne Warten", () => {
    const zeilen = Array.from({ length: 12_000 }, (_, i) => ({ bestellung: `o${i}`, nummer: `B-${i}` })).flatMap((b) => [
      zeile("SALE", 1_000, b),
      zeile("FEE", 30, b),
    ]);
    const start = performance.now();
    const gelesen = betraege(auszahlung(12_000 * 970, zeilen));
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(gelesen).toHaveLength(12_001);
    expect(gelesen).toContainEqual(["payment", 1_000, -30]);
  });

  it("entscheidet die Richtung einer Korrektur nach der Summe", () => {
    const zeilen = [zeile("SALE", 1_000, verkauf), zeile("CORRECTION", 100)];
    expect(betraege(auszahlung(1_100, zeilen))).toContainEqual(["adjustment", 100, 0]);
    expect(betraege(auszahlung(900, zeilen))).toContainEqual(["adjustment", -100, 0]);
  });

  it("bucht eine zurückgenommene Provision als Abgang", () => {
    const zeilen = [zeile("SALE", 1_000, verkauf), zeile("COMMISSION", 80), zeile("COMMISSION", 30, { einzelart: "COMMISSION_RETURN" })];
    expect(betraege(auszahlung(1_050, zeilen))).toContainEqual(["adjustment", -30, 0]);
  });

  it("zählt bei getrennter Gebührenrechnung nur die Zahlungen und lässt die Rechnung selbst aus", () => {
    const zeilen = [zeile("SALE", 1_000, verkauf), zeile("FEE", 30, verkauf)];
    expect(betraege(auszahlung(1_000, zeilen, { abrechnung: "GROSS" }))).toEqual([
      ["payment", 1_000, 0],
      ["payout", -1_000, 0],
    ]);
    expect(klarnaAuszahlung(auszahlung(0, [zeile("FEE", 30)], { abrechnung: "GROSS_FEE" }))).toHaveProperty("ausgelassen");
    expect(klarnaAuszahlung(auszahlung(0, [], { abrechnung: "DEBT_STATEMENT" }))).toHaveProperty("ausgelassen");
  });

  it.each([
    ["fremde Währung", auszahlung(1_000, [zeile("SALE", 1_000)], { waehrung: "SEK" }), "in SEK"],
    ["unbekannte Art", auszahlung(1_000, [zeile("SALE", 1_000), zeile("NEU", 5)]), "die Art „NEU“"],
    ["Summe geht nicht auf", auszahlung(1_001, [zeile("SALE", 1_000)]), "ergeben nicht den ausgezahlten Betrag"],
  ])("bleibt ganz draußen: %s", (_, a, grund) => {
    const { bewegungen, unklar } = klarnaBewegungen([a]);
    expect(bewegungen).toEqual([]);
    expect(unklar[0]!.reason).toContain(grund);
  });
});

const KOPF =
  "total_sale_amount;total_fee_amount;total_return_amount;total_holdback_amount;total_repay_amount;total_release_amount;total_settlement_amount;total_tax_amount;payment_reference;settlement_currency;payout_date;merchant_id;merchant_settlement_type";
const LISTE =
  "type;capture_date;sale_date;order_id;short_order_id;merchant_reference1;merchant_reference2;amount;posting_currency;tax_amount;detailed_type;payment_reference";
const csv = (zeilen: string[], trenner = ";") => new TextEncoder().encode(zeilen.join("\n").replaceAll(";", trenner));
const BERICHT = [
  KOPF,
  '"119.00";"3.00";"19.00";"0.00";"0.00";"0.00";"96.43";"0.57";"900001";"EUR";"2026-05-12T00:00:00.000Z";"K900001";"NET"',
  LISTE,
  '"SALE";"2026-05-02T08:00:00.000Z";"2026-05-01T09:30:00.000Z";"o1";"SHORT1";"B-1001";"";"119.00";"EUR";"";"PURCHASE";"900001"',
  '"FEE";"2026-05-02T08:00:00.000Z";"2026-05-01T09:30:00.000Z";"o1";"SHORT1";"B-1001";"";"3.00";"EUR";"0.57";"PURCHASE_FEE_PERCENTAGE";"900001"',
  '"RETURN";"2026-05-06T08:00:00.000Z";"2026-05-01T09:30:00.000Z";"o1";"SHORT1";"B-1001";"";"19.00";"EUR";"";"PURCHASE_RETURN";"900001"',
];

/** Dieselbe Auszahlung, wie die Schnittstelle sie nennt */
const PAYOUT = {
  totals: { settlement_amount: 9_643, sale_amount: 11_900, fee_amount: 300, tax_amount: 57, return_amount: 1_900 },
  payment_reference: "900001",
  payout_date: "2026-05-12T00:00:00Z",
  currency_code: "EUR",
  merchant_settlement_type: "NET",
  merchant_id: "K900001",
};
const bestellung = { order_id: "o1", short_order_id: "SHORT1", merchant_reference1: "B-1001", payment_reference: "900001", currency_code: "EUR" };
const TRANSAKTIONEN = [
  { ...bestellung, type: "SALE", detailed_type: "PURCHASE", amount: 11_900, capture_date: "2026-05-02T08:00:00Z" },
  { ...bestellung, type: "FEE", detailed_type: "PURCHASE_FEE_PERCENTAGE", amount: 300, vat_amount: 57, capture_date: "2026-05-02T08:00:00Z" },
  { ...bestellung, type: "RETURN", detailed_type: "PURCHASE_RETURN", amount: 1_900, capture_date: "2026-05-06T08:00:00Z" },
];

function api(antworte: (url: URL, nummer: number) => { status?: number; body: unknown }) {
  const aufrufe: { url: URL; authorization: string }[] = [];
  const holen = (async (adresse: string, init: RequestInit) => {
    const url = new URL(adresse);
    aufrufe.push({ url, authorization: (init.headers as Record<string, string>).authorization! });
    const { status = 200, body } = antworte(url, aufrufe.length);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { aufrufe, optionen: { fetch: holen, sleep: async () => {} } };
}

describe("Klarna: Bericht und Abruf", () => {
  const erwartet = [
    ["2026-05-12", 11_900],
    ["2026-05-12", -357],
    ["2026-05-12", -1_900],
    ["2026-05-12", -9_643],
  ];

  it("liest den CSV-Bericht, auch mit Komma getrennt und mit deutschen Beträgen", () => {
    const s = parseStatement(csv(BERICHT), "bericht.csv");
    expect(s.format).toBe("klarna-csv");
    expect(s.transactions.map((t) => [t.bookingDate, t.amount])).toEqual(expect.arrayContaining(erwartet));
    expect(s.transactions).toHaveLength(4);
    expect(parseStatement(csv(BERICHT, ","), "bericht.csv").transactions).toEqual(s.transactions);
    const deutsch = BERICHT.map((z) => z.replace(/"(\d+)\.(\d\d)"/g, '"$1,$2"'));
    expect(parseStatement(csv(deutsch), "bericht.csv").transactions).toEqual(s.transactions);
  });

  it("sagt, welcher Bericht fehlt, und nimmt keinen, der nicht aufgeht", () => {
    expect(() => parseStatement(csv(BERICHT.slice(2)), "bericht.csv")).toThrow("mit der Zusammenfassung oben");
    expect(() => parseStatement(csv(BERICHT.map((z) => z.replace("96.43", "96.44"))), "bericht.csv")).toThrow("ergeben nicht den ausgezahlten Betrag");
  });

  it("nimmt keinen Bericht, der mitten in einer Zeile endet (#4420)", () => {
    const voll = BERICHT.join("\n");
    const bisZumBetrag = voll.slice(0, voll.lastIndexOf(";"));
    expect(() => parseStatement(new TextEncoder().encode(bisZumBetrag), "bericht.csv")).toThrow(/^Die Datei bricht in Zeile \d+ ab/);
  });

  it("nimmt keinen Bericht ohne Auszahlung, dem laut Zusammenfassung Bewegungen fehlen", () => {
    // Zusammenfassung: Verkauf 119,00 €, Erstattung 50,00 €; in der Liste steht nur die Erstattung
    const ohneVerkauf = [
      KOPF,
      '"119.00";"0.00";"50.00";"0.00";"0.00";"0.00";"0.00";"0.00";"900002";"EUR";"2026-05-12T00:00:00.000Z";"K900001";"NET"',
      LISTE,
      '"RETURN";"2026-05-06T08:00:00.000Z";"";"o1";"SHORT1";"B-1001";"";"50.00";"EUR";"";"PURCHASE_RETURN";"900002"',
    ];
    expect(() => parseStatement(csv(ohneVerkauf), "bericht.csv")).toThrow("69,00");
    const schuld = ohneVerkauf.map((z) => z.replace('"119.00"', '"0.00"'));
    expect(parseStatement(csv(schuld), "bericht.csv").transactions.map((t) => t.amount)).toEqual([-5_000]);
    // `total_deposit_amount` nennt die neue Schuld selbst
    const mitSchuld = (betrag: string) => [`${KOPF};total_deposit_amount`, `${schuld[1]};"${betrag}"`, ...schuld.slice(2)];
    expect(parseStatement(csv(mitSchuld("50.00")), "bericht.csv").transactions).toHaveLength(1);
    expect(() => parseStatement(csv(mitSchuld("60.00")), "bericht.csv")).toThrow("60,00");
  });

  it("nennt die Spalten, ohne die eine Zeile später doppelt käme, und eine Grenze für die Größe", () => {
    const ohne = (...weg: string[]) => {
      const behalten = LISTE.split(";").flatMap((s, i) => (weg.includes(s) ? [] : [i]));
      return csv(BERICHT.map((z, i) => (i < 2 ? z : behalten.map((n) => z.split(";")[n]).join(";"))));
    };
    expect(() => parseStatement(ohne("order_id"), "bericht.csv")).toThrow("fehlt die Spalte „order_id“");
    expect(() => parseStatement(ohne("tax_amount", "capture_date"), "bericht.csv")).toThrow("fehlen die Spalten „capture_date“ und „tax_amount“");
    expect(parseStatement(ohne("detailed_type"), "bericht.csv").transactions).toHaveLength(4);
    const zuViele = [...BERICHT, ...Array.from({ length: 100_000 }, () => BERICHT[3]!)];
    expect(() => parseStatement(csv(zuViele), "bericht.csv")).toThrow("100.003 Zeilen, OpenBuch liest höchstens 100.000");
  });

  it("holt über die Schnittstelle dieselben Zeilen wie aus der Datei", async () => {
    const { aufrufe, optionen } = api((url) => {
      if (url.pathname.endsWith("/payouts")) return { body: { payouts: [PAYOUT], pagination: { count: 1, total: 1 } } };
      // Die Adresse der nächsten Seite nennt einen fremden Rechner: Der Zugang bleibt trotzdem bei Klarna
      if (url.searchParams.get("offset") === "2") return { body: { transactions: TRANSAKTIONEN.slice(2), pagination: {} } };
      return {
        body: {
          transactions: TRANSAKTIONEN.slice(0, 2),
          pagination: { next: "https://fremd.example/settlements/v1/transactions?payment_reference=900001&size=500&offset=2" },
        },
      };
    });
    const auszahlungen = await klarnaClient({ zugang: "klarna_live_api_geheim", ...optionen }).auszahlungen("2026-05-01", "2026-05-31");
    expect(aufrufe.map((a) => a.url.hostname)).toEqual(Array(3).fill("api.klarna.com"));
    expect(aufrufe[0]!.authorization).toBe("Basic klarna_live_api_geheim");
    expect(Object.fromEntries(aufrufe[0]!.url.searchParams)).toEqual({ start_date: "2026-05-01T00:00:00Z", end_date: "2026-05-31T23:59:59Z", size: "500" });
    const { bewegungen, unklar } = klarnaBewegungen(auszahlungen);
    expect(unklar).toEqual([]);
    const { statement } = pspLieferung({
      ...{ provider: "klarna", name: "Klarna", accountId: "K900001", dateFrom: "2026-05-01", dateTo: "2026-05-31", fetchedAt: TAG, bewegungen, unklar },
    });
    const datei = parseStatement(csv(BERICHT), "bericht.csv");
    expect(statement.transactions).toEqual(datei.transactions);
    expect(datei.haendler).toBe("K900001");
  });

  it("meldet sich mit älteren Zugangsdaten als HTTP Basic an und zeigt den Zugang nie in einer Meldung", async () => {
    const { aufrufe, optionen } = api(() => ({ status: 401, body: { error_messages: [`Bad ${Buffer.from("K1_a:pw").toString("base64")}`] } }));
    const liste = klarnaClient({ zugang: "pw", benutzer: "K1_a", ...optionen }).liste("2026-05-01", "2026-05-31");
    await expect(liste).rejects.toThrow("Zugriff abgelehnt: Bad …");
    expect(aufrufe[0]!.authorization).toBe(`Basic ${Buffer.from("K1_a:pw").toString("base64")}`);
  });
});
