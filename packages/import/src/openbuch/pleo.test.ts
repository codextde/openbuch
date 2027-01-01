import { describe, expect, it } from "vitest";
import { BelegdateiZuGross } from "./belegdatei.ts";
import { type KartenBetrag, lesartVorschlag, lesartWiderlegt, wirkung } from "./karten-lesart.ts";
import { type PleoAttrappe, pleoAttrappe, pleoFetch, PLEO_FIRMA, type PleoTestbuchung } from "./pleo-attrappe.ts";
import { pleoBetraege, pleoBewegungen, pleoClient, pleoFrage } from "./pleo.ts";
import { pspLieferung } from "./psp-lieferung.ts";

const client = (a: PleoAttrappe) => pleoClient({ zugang: a.schluessel, fetch: pleoFetch(a), sleep: async () => {} });
const buchung = (id: string, familie: string, betrag: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => {
  const [family = "", subFamily = null] = familie.split("/");
  return { id, family, subFamily, wirkung: betrag, settledAt: "2026-07-03T10:00:00Z", ...teile };
};
const ZEITRAUM = { von: "2026-07-01", bis: "2026-07-31" };
const gelesen = async (a: PleoAttrappe) => client(a).abgeschlossene(PLEO_FIRMA, ZEITRAUM.von);

const ALLTAG = [
  buchung("b1", "WALLET/LOAD", 50_000),
  buchung("b2", "CARD_PURCHASE/ONLINE", -1_190, { haendler: "Büro Lindner", note: "Papier  für\nden Drucker" }),
  buchung("b3", "CARD_PURCHASE/IN_STORE", 1_190, { haendler: "Büro Lindner" }),
  buchung("b4", "CARD_PURCHASE/ATM", -5_000, { original: { currency: "USD", minors: -5_612 } }),
  buchung("b5", "CARD_PURCHASE", 300, { haendler: "Hotel am See" }),
  buchung("b6", "PLEO_INVOICE/PLEO_INVOICE", -3_900),
  buchung("b7", "OVERDRAFT/FEE", -990),
  buchung("b8", "WALLET/UNLOAD", -10_000),
  buchung("b9", "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE", -2_500),
];

describe("Richtung der Beträge", () => {
  it.each(["minus", "plus"] as const)("liest dieselben Umsätze, wenn Pleo Abgänge mit „%s“ nennt", async (vorzeichen) => {
    const buchungen = await gelesen(pleoAttrappe({ vorzeichen, buchungen: ALLTAG }));
    expect(pleoFrage(buchungen)).toMatchObject({ vorschlag: vorzeichen, gegenteil: null, ohneRichtung: 0, anlass: "" });
    const { bewegungen, unklar, summe } = pleoBewegungen(buchungen, vorzeichen, ZEITRAUM);
    expect(Object.fromEntries(bewegungen.map((b) => [b.id, b.betrag]))).toEqual(Object.fromEntries(ALLTAG.map((b) => [b.id, b.wirkung])));
    expect([unklar, summe]).toEqual([[], ALLTAG.reduce((s, b) => s + b.wirkung, 0)]);
  });

  it("nimmt ohne Vorzeichen die Richtung der Art und lässt stehen, wozu Pleo keine nennt", async () => {
    const buchungen = await gelesen(pleoAttrappe({ vorzeichen: "ohne", buchungen: ALLTAG.filter((b) => b.id !== "b3") }));
    expect(pleoFrage(buchungen)).toMatchObject({ vorschlag: "ohne", gegenteil: null, ohneRichtung: 1 });
    const { bewegungen, unklar } = pleoBewegungen(buchungen, "ohne", ZEITRAUM);
    expect(Object.fromEntries(bewegungen.map((b) => [b.id, b.betrag]))).toMatchObject({ b1: 50_000, b2: -1_190, b8: -10_000 });
    expect(unklar).toEqual([
      { sourceEventId: "b5", bookingDate: "2026-07-03", reason: "Bei „Kartenzahlung“ passt das Vorzeichen nicht zur bestätigten Richtung." },
    ]);
  });

  it("lässt beide Antworten offen, solange nur Käufe da sind, und merkt an der nächsten Aufladung eine falsche", async () => {
    const kaeufe = pleoBetraege(await gelesen(pleoAttrappe({ vorzeichen: "plus", buchungen: [ALLTAG[1]!, ALLTAG[3]!] })));
    expect(pleoFrage(await gelesen(pleoAttrappe({ vorzeichen: "plus", buchungen: [ALLTAG[1]!] })))).toMatchObject({
      vorschlag: "plus",
      zeilen: [{ name: "Büro Lindner", text: "Kartenzahlung · Papier für den Drucker", betrag: -1_190 }],
      gegenteil: { lesart: "minus", zeilen: [{ text: "Kartenzahlung, erstattet · Papier für den Drucker", betrag: 1_190 }] },
    });
    expect([lesartWiderlegt(kaeufe, "plus"), lesartWiderlegt(kaeufe, "minus")]).toEqual([false, false]);
    const mitAufladung = pleoBetraege(await gelesen(pleoAttrappe({ vorzeichen: "plus", buchungen: ALLTAG })));
    expect([lesartWiderlegt(mitAufladung, "plus"), lesartWiderlegt(mitAufladung, "minus")]).toEqual([false, true]);
  });

  it("hält eine einzelne unpassende Buchung nicht für eine falsche Antwort", () => {
    const kauf: KartenBetrag = { betrag: -100, richtung: -1, umkehrbar: true };
    const falschHerum: KartenBetrag = { betrag: -100, richtung: 1 };
    expect(lesartVorschlag([kauf, falschHerum, { betrag: 100, richtung: 1 }])).toBe("minus");
    expect(lesartWiderlegt([kauf, falschHerum], "minus")).toBe(false);
    expect(wirkung(falschHerum, "minus")).toBeNull();
    expect(lesartWiderlegt([falschHerum], "minus")).toBe(true);
  });
});

describe("Pleo", () => {
  it("nennt Händler, Notiz und Betrag in der Währung des Kaufs und trennt Erstattung, Gebühr und Auszahlung", async () => {
    const { bewegungen, unklar } = pleoBewegungen(await gelesen(pleoAttrappe({ buchungen: ALLTAG })), "minus", ZEITRAUM);
    const { batch, statement } = pspLieferung({
      ...{ provider: "pleo" as const, name: "Pleo", accountId: PLEO_FIRMA, dateFrom: ZEITRAUM.von, dateTo: ZEITRAUM.bis },
      ...{ fetchedAt: "2026-08-01T10:00:00.000Z", bewegungen, unklar },
    });
    expect(statement.transactions.map((t) => [t.bankReference, t.type, t.counterpartyName, t.purpose.replaceAll("\u00a0", " ")])).toEqual([
      ["b1", "Korrektur", "Pleo", "Aufladung vom Bankkonto"],
      ["b2", "Zahlung", "Büro Lindner", "Kartenzahlung · Papier für den Drucker"],
      ["b3", "Erstattung", "Büro Lindner", "Kartenzahlung, erstattet"],
      ["b4", "Zahlung", "Pleo", "Bargeldabhebung · 56,12 USD"],
      ["b5", "Rückbelastung", "Hotel am See", "Kartenzahlung, rückabgewickelt"],
      ["b6", "Zahlung", "Pleo", "Rechnung von Pleo"],
      ["b7", "Gebühr", "Pleo", "Gebühr · Überziehungsrahmen"],
      ["b8", "Auszahlung", "Pleo", "Auszahlung aufs Bankkonto"],
      ["b9", "Zahlung", "Pleo", "Auslagen erstattet"],
    ]);
    expect(batch.movements[1]).toMatchObject({
      references: { providerReference: "b2", eventCode: "CARD_PURCHASE/ONLINE" },
      sourceTimestamp: "2026-07-03T10:00:00Z",
    });
  });

  it("zeigt Unbekanntes und Fremdwährung, übergeht Auslagen und bucht am deutschen Tag", async () => {
    const buchungen = [
      buchung("n1", "CARD_PURCHASE/ONLINE", -100, { settledAt: "2026-06-30T22:30:00Z" }),
      buchung("n2", "CARD_PURCHASE/ONLINE", -100, { settledAt: "2026-06-30T21:30:00Z" }),
      buchung("n3", "NEUES/ETWAS", -100),
      buchung("n4", "CARD_PURCHASE/ONLINE", -100, { waehrung: "SEK" }),
      buchung("n5", "OUT_OF_POCKET", -100),
      buchung("n6", "BILL_INVOICE", -100),
      buchung("n7", "CARD_PURCHASE/ONLINE", -100, { status: "COMPLETED_EXTERNALLY" }),
      buchung("n8", "CARD_PURCHASE/ONLINE", 0),
      buchung("n9", "CARD_PURCHASE/KIOSK", -700, { settledAt: "2026-07-31T22:30:00Z" }),
    ];
    const { bewegungen, unklar, summe } = pleoBewegungen(await gelesen(pleoAttrappe({ buchungen })), "minus", ZEITRAUM);
    expect(bewegungen.map((b) => [b.id, b.tag])).toEqual([["n1", "2026-07-01"]]);
    expect(unklar.map((u) => u.reason)).toEqual([
      "Pleo nennt die Art „NEUES/ETWAS“, die OpenBuch nicht kennt.",
      "Pleo nennt für eine Buchung keinen Betrag in Euro (SEK).",
    ]);
    // Die Buchung vom 1. August steht schon im Guthaben, aber noch nicht in diesem Zeitraum
    expect(summe).toBe(-800);
  });

  it("blättert alle Seiten durch und hört auf, wenn Pleo immer dieselbe Stelle nennt", async () => {
    const viele = Array.from({ length: 230 }, (_, i) => buchung(`v${i}`, "CARD_PURCHASE/ONLINE", -1 - i));
    const a = pleoAttrappe({ buchungen: viele });
    expect(new Set((await gelesen(a)).map((b) => b.id)).size).toBe(230);
    expect(a.anfragen).toHaveLength(3);
    expect(await client(a).neueste(PLEO_FIRMA, 50)).toHaveLength(50);
    expect(a.anfragen).toHaveLength(4);
    // Die Anleitung zum Blättern zeigt die Angaben eine Ebene tiefer als das Datenmodell
    const pageInfo = { hasNextPage: true, hasPreviousPage: false, startCursor: "cursor123", endCursor: "cursor456", total: "120" };
    const endlos = (async () => Response.json({ data: [], pagination: { pageInfo } })) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "x", fetch: endlos }).abgeschlossene(PLEO_FIRMA, ZEITRAUM.von)).rejects.toThrow("Pleo nennt kein Ende der Liste.");
  });

  it("meldet sich mit dem Schlüssel als Benutzername an und nennt ihn in keinem Fehler", async () => {
    const a = pleoAttrappe({ guthaben: 1_234 });
    expect(await client(a).firma()).toBe(PLEO_FIRMA);
    expect(await client(a).guthaben(PLEO_FIRMA)).toEqual({ currency: "EUR", value: 1_234 });
    const falsch = pleoClient({ zugang: "geheim-falsch", fetch: pleoFetch(a) });
    await expect(falsch.firma()).rejects.toMatchObject({ status: 401, message: "Zugriff abgelehnt: Invalid API key" });
    const plaudert = ((_: string, init: RequestInit) =>
      Promise.resolve(
        Response.json({ error: { type: "X", message: `geheim-falsch ${new Headers(init.headers).get("authorization")}` } }, { status: 400 }),
      )) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "geheim-falsch", fetch: plaudert }).firma()).rejects.toThrow("HTTP 400: … Basic …");
    const gruppe = (async () => Response.json({ resource: "urn:pleo:organization:1" })) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "x", fetch: gruppe }).firma()).rejects.toThrow("zu keiner einzelnen Firma");
  });

  it("holt Belege seit einem Zeitpunkt, die Datei ohne Schlüssel und eine fehlende Quelle als gespeicherte Datei", async () => {
    const beleg = (id: string, createdAt: string, ohneQuelle = false) => ({
      id,
      buchung: "b2",
      createdAt,
      mimeType: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
      ohneQuelle,
    });
    const a = pleoAttrappe({ buchungen: ALLTAG, belege: [beleg("r1", "2026-07-01T10:00:00Z"), beleg("r2", "2026-07-04T10:00:00Z", true)] });
    const neu = await client(a).belege(PLEO_FIRMA, "2026-07-02T00:00:00Z");
    expect(neu.map((b) => b.id)).toEqual(["r2"]);
    const frisch = await client(a).beleg(neu[0]!);
    expect([...(await client(a).datei(frisch.url, 3))]).toEqual([1, 2, 3]);
    await expect(client(a).datei(frisch.url, 2)).rejects.toBeInstanceOf(BelegdateiZuGross);
    await expect(client(a).datei("http://dateien.example/r2", 3)).rejects.toThrow("keine sichere Adresse");
  });
});
