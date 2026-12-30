import { addDays } from "@haben/core";
import { describe, expect, it } from "vitest";
import { gocardlessBewegungen, gocardlessClient } from "./gocardless.ts";
import { mollieBewegungen, mollieClient } from "./mollie.ts";
import { PspApiError } from "./psp-abfrage.ts";
import { pspLieferung } from "./psp-lieferung.ts";
import { sumupBewegungen, sumupClient } from "./sumup.ts";

/* Antworten nach der Beschreibung der Schnittstellen, Kennungen und Namen erfunden */

type Antwort = { status?: number; body: unknown; headers?: Record<string, string> };

/** Nachgebaute API: beantwortet jede Adresse mit `antworte` und merkt sich die Aufrufe */
function api(antworte: (url: URL, nummer: number) => Antwort) {
  const aufrufe: { url: URL; headers: Record<string, string> }[] = [];
  const holen = (async (adresse: string, init: RequestInit) => {
    const url = new URL(adresse);
    aufrufe.push({ url, headers: init.headers as Record<string, string> });
    const { status = 200, body, headers } = antworte(url, aufrufe.length);
    return new Response(JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return { aufrufe, optionen: { fetch: holen, sleep: async () => {} } };
}

const eur = (value: string, currency = "EUR") => ({ currency, value });
const mollieZeile = (id: string, type: string, brutto: string, abzug: string, netto: string, createdAt: string, context: object = {}) => ({
  id,
  type,
  initialAmount: eur(brutto),
  deductions: eur(abzug),
  resultAmount: eur(netto),
  createdAt,
  context,
});
const mollieSeite = (liste: unknown[], naechste: string | null) => ({
  _embedded: { balance_transactions: liste },
  _links: { next: naechste ? { href: `https://api.mollie.com/v2/balances/primary/transactions?from=${naechste}&limit=250` } : null },
});

describe("Mollie", () => {
  it("liest neueste zuerst bis vor den Start und keine Seite mehr", async () => {
    const { aufrufe, optionen } = api((url) => {
      const ab = url.searchParams.get("from");
      if (!ab) return { body: mollieSeite([mollieZeile("baltr_3", "payment", "10.00", "0.00", "10.00", "2026-05-03T10:00:00Z")], "baltr_2") };
      if (ab === "baltr_2") return { body: mollieSeite([mollieZeile("baltr_2", "payment", "20.00", "0.00", "20.00", "2026-04-01T10:00:00Z")], "baltr_1") };
      throw new Error("zu weit gelesen");
    });
    const liste = await mollieClient({ zugang: "access_x", ...optionen }).bewegungen("2026-05-01");
    expect(liste.map((t) => t.id)).toEqual(["baltr_3"]);
    expect(aufrufe[0]!.headers.authorization).toBe("Bearer access_x");
  });

  it("nennt eine Zahlung nach ihrer Kennung, trennt die Gebühr ab und lässt Reserven und Fremdwährung stehen", () => {
    const { bewegungen, unklar } = mollieBewegungen(
      [
        mollieZeile("baltr_1", "payment", "119.00", "-0.35", "118.65", "2026-05-02T22:30:00Z", { paymentId: "tr_1", paymentDescription: "RE-1001" }),
        mollieZeile("baltr_2", "refund", "-19.00", "-0.25", "-19.25", "2026-05-03T10:00:00Z", { paymentId: "tr_1", refundId: "re_1" }),
        mollieZeile("baltr_3", "outgoing-transfer", "-99.40", "0.00", "-99.40", "2026-05-04T10:00:00Z", { settlementId: "stl_1", transferId: "trf_1" }),
        { ...mollieZeile("baltr_4", "payment", "50.00", "-5.00", "45.00", "2026-05-04T10:00:00Z"), deductionDetails: { reservations: eur("-5.00") } },
        { ...mollieZeile("baltr_5", "payment", "50.00", "0.00", "50.00", "2026-05-04T10:00:00Z"), initialAmount: eur("50.00", "USD") },
        mollieZeile("baltr_6", "balance-reserve", "-50.00", "0.00", "-50.00", "2026-05-04T10:00:00Z"),
        mollieZeile("baltr_7", "payment", "5.00", "0.00", "5.00", "2026-05-31T23:00:00Z"),
      ],
      "2026-05-31",
    );
    expect(bewegungen.map((b) => [b.id, b.kind, b.tag, b.betrag, b.gebuehr])).toEqual([
      // Halb elf abends in UTC ist in Deutschland schon der nächste Tag
      ["tr_1", "payment", "2026-05-03", 11900, -35],
      ["baltr_2", "refund", "2026-05-03", -1900, -25],
      ["baltr_3", "payout", "2026-05-04", -9940, 0],
    ]);
    expect(bewegungen[0]!.text).toBe("Zahlung · RE-1001 · tr_1");
    expect(unklar.map((u) => u.sourceEventId)).toEqual(["baltr_4", "baltr_5", "baltr_6"]);
  });

  it("wiederholt nach 429, meldet eine Ablehnung ohne das Token und lehnt fremde Antworten ab", async () => {
    const langsam = api((_url, n) => (n === 1 ? { status: 429, body: {}, headers: { "retry-after": "1" } } : { body: { id: "bal_1", currency: "EUR" } }));
    expect(await mollieClient({ zugang: "access_x", ...langsam.optionen }).guthaben()).toEqual({ id: "bal_1", currency: "EUR" });
    const abgelehnt = api(() => ({ status: 401, body: { detail: "Token access_geheim ist gesperrt" } }));
    const fehler = await mollieClient({ zugang: "access_geheim", ...abgelehnt.optionen })
      .guthaben()
      .catch((e: unknown) => e);
    expect(fehler).toMatchObject({ status: 401, message: "Zugriff abgelehnt: Token … ist gesperrt" });
    expect(fehler).toBeInstanceOf(PspApiError);
    await expect(mollieClient({ zugang: "access_x", ...api(() => ({ body: { ok: true } })).optionen }).guthaben()).rejects.toThrow("anders als erwartet");
  });
});

const sumupZeile = (id: number, type: string, amount: number, fee: number, mehr: object = {}) => ({
  id: String(id),
  type,
  amount,
  fee,
  date: "2026-05-04",
  currency: "EUR",
  status: "SUCCESSFUL",
  reference: "AUSZ1",
  transaction_code: `TX${id}`,
  ...mehr,
});

describe("Zeitgrenze und Text", () => {
  it("wartet auf einen stummen Anbieter nur einmal, wiederholt nach einem Netzfehler", async () => {
    // let: Zahl der Anfragen
    let anfragen = 0;
    const stumm = (async (_: string, init: RequestInit) => {
      anfragen++;
      return new Promise((__, ablehnen) => init.signal!.addEventListener("abort", () => ablehnen(init.signal!.reason)));
    }) as unknown as typeof fetch;
    const client = (holen: typeof fetch) => mollieClient({ zugang: "access_x", fetch: holen, sleep: async () => {}, timeoutMs: 20 }).bewegungen("2026-05-01");
    await expect(client(stumm)).rejects.toThrow("Mollie antwortet nicht. Versuche es später noch einmal.");
    expect(anfragen).toBe(1);
    const weg = (async () => {
      anfragen++;
      throw Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
    }) as unknown as typeof fetch;
    await expect(client(weg)).rejects.toThrow(/^Mollie nicht erreichbar/);
    expect(anfragen).toBe(5);
  });

  it("lässt NUL-Zeichen aus den Texten weg, PostgreSQL speichert sie nicht", async () => {
    const zeile = mollieZeile("baltr_1", "payment", "10.00", "0.00", "10.00", "2026-05-03T10:00:00Z", { paymentDescription: "RE\0-1" });
    const { optionen } = api(() => ({ body: mollieSeite([zeile], null) }));
    const liste = await mollieClient({ zugang: "access_x", ...optionen }).bewegungen("2026-05-01");
    expect(JSON.stringify(liste)).toContain("RE-1");
    expect(JSON.stringify(liste)).not.toContain("u0000");
  });
});

describe("SumUp", () => {
  it("rechnet jede Kartenzahlung brutto hoch und schließt mit der Auszahlung ab", async () => {
    const { aufrufe, optionen } = api(() => ({
      body: [sumupZeile(1, "PAYOUT", 132.45, 2.55), sumupZeile(2, "PAYOUT", 49.16, 0.84), sumupZeile(3, "REFUND_DEDUCTION", 20, 0)],
    }));
    const zeilen = await sumupClient({ zugang: "sup_sk_x", haendler: "MABC1", ...optionen }).auszahlungen("2026-05-01", "2026-05-31");
    expect(aufrufe[0]!.url.pathname).toBe("/v1.0/merchants/MABC1/payouts");
    const { bewegungen, unklar } = sumupBewegungen(zeilen);
    expect(unklar).toEqual([]);
    expect(bewegungen.map((b) => [b.kind, b.betrag, b.gebuehr])).toEqual([
      ["payment", 13500, -255],
      ["payment", 5000, -84],
      ["refund", -2000, 0],
      ["payout", -16161, 0],
    ]);
    expect(bewegungen.reduce((s, b) => s + b.betrag + b.gebuehr, 0)).toBe(0);
  });

  it("fragt nach einer vollen Antwort kürzere Zeiträume und verliert keine Zeile", async () => {
    // 200 Zeilen am Tag, 90 Tage: 18.000 Zeilen, von denen SumUp auf einmal nur 9.999 nennt
    const alle = Array.from({ length: 90 }, (_, tag) => addDays("2026-01-01", tag)).flatMap((date, tag) =>
      Array.from({ length: 200 }, (_, i) => sumupZeile(tag * 200 + i, "PAYOUT", 1, 0, { date, reference: `A${tag}` })),
    );
    const { aufrufe, optionen } = api((url) => {
      const [von, bis, limit] = ["start_date", "end_date", "limit"].map((name) => url.searchParams.get(name)!) as [string, string, string];
      return { body: alle.filter((z) => z.date >= von && z.date <= bis).slice(0, Number(limit)) };
    });
    const zeilen = await sumupClient({ zugang: "sup_sk_x", haendler: "MABC1", ...optionen }).auszahlungen("2026-01-01", "2026-03-31");
    expect(zeilen.map((z) => z.id)).toEqual(alle.map((z) => z.id));
    expect(aufrufe).toHaveLength(3);
  });

  it("übernimmt nichts, wenn schon ein einzelner Tag die Antwort füllt", async () => {
    const voll = Array.from({ length: 9999 }, (_, i) => sumupZeile(i, "PAYOUT", 1, 0));
    const { optionen } = api((url) => ({
      body: url.searchParams.get("start_date")! <= "2026-05-04" && url.searchParams.get("end_date")! >= "2026-05-04" ? voll : [],
    }));
    const client = sumupClient({ zugang: "sup_sk_x", haendler: "MABC1", ...optionen });
    await expect(client.auszahlungen("2026-05-01", "2026-05-31")).rejects.toThrow("SumUp nennt für den 04.05.2026 mehr Zeilen");
  });

  it("lässt eine Auszahlung mit unbekannter Zeile ganz offen, die anderen nicht", () => {
    const { bewegungen, unklar } = sumupBewegungen([
      sumupZeile(1, "PAYOUT", 10, 0),
      sumupZeile(2, "NEUES", 5, 0),
      sumupZeile(3, "PAYOUT", 7, 0, { reference: "AUSZ2" }),
    ]);
    expect(bewegungen.map((b) => b.betrag)).toEqual([700, -700]);
    expect(unklar.map((u) => u.sourceEventId)).toEqual(["2", "auszahlung:2026-05-04 AUSZ1"]);
  });
});

describe("GoCardless", () => {
  const payout = (id: string, mehr: object = {}) => ({
    id,
    amount: 9780,
    deducted_fees: 220,
    currency: "EUR",
    created_at: "2026-05-04T08:00:00.000Z",
    payout_type: "merchant",
    reference: "OPENBUCH-1",
    status: "paid",
    ...mehr,
  });
  const antwort = (posten: object[], auszahlungen = [payout("PO1")]) =>
    api((url) => {
      if (url.pathname === "/payouts") {
        const zweite = url.searchParams.get("after");
        return {
          body: { payouts: zweite ? auszahlungen.slice(1) : auszahlungen.slice(0, 1), meta: { cursors: { after: !zweite && auszahlungen[1] ? "PO1" : null } } },
        };
      }
      if (url.pathname === "/payout_items") return { body: { payout_items: posten, meta: { cursors: { after: null } } } };
      return { body: { payments: { description: "RE-1001", reference: null } } };
    });
  const posten = [
    { type: "payment_paid_out", amount: "12000.0", links: { payment: "PM1" } },
    { type: "payment_charged_back", amount: "-2000.0", links: { payment: "PM2" } },
    { type: "gocardless_fee", amount: "-219.6", links: { payment: "PM1" } },
  ];

  it("löst eine Auszahlung in ihre Lastschriften auf und nimmt die Gebühr in einer Zeile", async () => {
    const { aufrufe, optionen } = antwort(posten, [payout("PO1"), payout("PO2", { status: "pending" })]);
    const liste = await gocardlessClient({ zugang: "live_x", ...optionen }).auszahlungen("2026-05-01");
    expect(aufrufe[0]!.headers["gocardless-version"]).toBe("2015-07-06");
    const { bewegungen, unklar } = gocardlessBewegungen(liste, "2026-05-31");
    expect(bewegungen.map((b) => [b.kind, b.betrag])).toEqual([
      ["payment", 12000],
      ["chargeback", -2000],
      ["fee", -220],
      ["payout", -9780],
    ]);
    expect(bewegungen[0]!.text).toBe("Lastschrift · RE-1001 · PM1");
    expect(unklar.map((u) => u.sourceEventId)).toEqual(["PO2"]);
  });

  it("sagt bei einer zurückgewiesenen Auszahlung, was zu tun ist, und nennt sie nicht unterwegs", () => {
    const { bewegungen, unklar } = gocardlessBewegungen([{ ...payout("PO1", { status: "bounced" }), posten: [] }], "2026-05-31");
    expect(bewegungen).toEqual([]);
    expect(unklar[0]!.reason).toContain("Deine Bank hat eine Auszahlung von GoCardless zurückgewiesen.");
  });

  it("übernimmt keine Auszahlung, deren Posten nicht aufgehen", async () => {
    const liste = await gocardlessClient({ zugang: "live_x", ...antwort(posten.slice(0, 1)).optionen }).auszahlungen("2026-05-01");
    expect(gocardlessBewegungen(liste, "2026-05-31")).toMatchObject({ bewegungen: [], unklar: [{ sourceEventId: "PO1" }] });
  });
});

it("Lieferung: Zahlung und Gebühr als zwei Umsätze unter derselben Kennung", () => {
  const { batch, statement } = pspLieferung({
    provider: "mollie",
    name: "Mollie",
    accountId: "bal_1",
    dateFrom: "2026-05-01",
    dateTo: "2026-05-31",
    fetchedAt: "2026-05-31T10:00:00.000Z",
    bewegungen: [
      { id: "tr_1", kind: "payment", tag: "2026-05-03", betrag: 11900, gebuehr: -35, text: "Zahlung · RE-1001" },
      { id: "baltr_9", kind: "fee", tag: "2026-05-04", betrag: -100, gebuehr: 0, text: "Mollie" },
    ],
    unklar: [],
  });
  expect(batch.movements.map((m) => [m.sourceEventId, m.component, m.amount])).toEqual([
    ["tr_1", "main", 11900],
    ["tr_1", "fee", -35],
    ["baltr_9", "main", -100],
  ]);
  expect(statement.transactions.map((t) => [t.type, t.purpose])).toEqual([
    ["Zahlung", "Zahlung · RE-1001"],
    ["Gebühr", "Gebühr · Zahlung · RE-1001"],
    ["Gebühr", "Gebühr · Mollie"],
  ]);
});
