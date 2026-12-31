import type { KlarnaAuszahlung, KlarnaClient, KlarnaZeile } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Berichte und Abruf von Klarna im selben Konto: Jede Zeile steht einmal da, und ein Konto bleibt bei einem Händler */

const TAG = new Date(Date.now() - 5 * 86_400_000).toISOString();
const START = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
const euro = (cent: number) => (cent / 100).toFixed(2);

const zeile = (art: string, betrag: number, einzelart = "", bestellung = ""): KlarnaZeile => ({
  ...{ art, betrag, einzelart, bestellung, nummer: bestellung && `B-${bestellung}`, steuer: 0, zeit: TAG },
});
const auszahlung = (referenz: string, betrag: number, zeilen: KlarnaZeile[], haendler = "K900001"): KlarnaAuszahlung => ({
  ...{ referenz, haendler, zeit: TAG, waehrung: "EUR", abrechnung: "NET", auszahlung: betrag, steuer: 0, steuerErstattung: 0 },
  ...{ einbehalten: 0, freigegeben: 0, verrechnet: 0, kopfsumme: null, zeilen },
});

/** Dieselbe Auszahlung als CSV-Bericht; `ohneEinzelart` lässt die Spalte `detailed_type` weg */
function bericht(a: KlarnaAuszahlung, { ohneEinzelart = false } = {}) {
  const zelle = (z: KlarnaZeile) => [z.art, z.zeit, z.bestellung, z.nummer, euro(z.betrag), "EUR", "0.00", ...(ohneEinzelart ? [] : [z.einzelart])];
  const zeilen = [
    ["total_settlement_amount", "payment_reference", "settlement_currency", "payout_date", "merchant_id", "merchant_settlement_type"],
    [euro(a.auszahlung), a.referenz, a.waehrung, a.zeit, a.haendler, a.abrechnung],
    ["type", "capture_date", "order_id", "merchant_reference1", "amount", "posting_currency", "tax_amount", ...(ohneEinzelart ? [] : ["detailed_type"])],
    ...a.zeilen.map(zelle),
  ];
  return { bytes: new TextEncoder().encode(zeilen.map((z) => z.join(";")).join("\n")), filename: `${a.referenz}.csv` };
}

describe.skipIf(!testDatabaseUrl)("Klarna: Datei und Abruf (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  // let: was die Schnittstelle gerade nennt
  let vonKlarna: KlarnaAuszahlung[] = [];

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    bank = await import("../bank/index.ts");
    psp.klarnaZugriff.client = () =>
      ({
        liste: async () => vonKlarna.map((a) => ({ payment_reference: a.referenz, payout_date: a.zeit, merchant_id: a.haendler })) as never,
        auszahlungen: async () => vonKlarna,
      }) satisfies KlarnaClient;
  }, 60_000);
  beforeEach(async () => {
    vonKlarna = [];
  });
  afterAll(async () => {
    await sql?.end();
  });

  const konto = async (name: string, index: number) =>
    (
      await sql`insert into bank_accounts (name, purpose, provider, ledger_index) values (${name}, 'zahlungsdienstleister', 'klarna', ${index}) returning id`
    )[0]!.id as string;
  const einlesen = async (a: KlarnaAuszahlung, kontoId: string, optionen = {}) => {
    const { added, skipped } = await bank.importStatement("test-user", bericht(a, optionen), kontoId);
    return { added, skipped };
  };
  const guthaben = async (kontoId: string) =>
    (await sql`select coalesce(sum(amount), 0)::int as summe from bank_transactions where bank_account_id = ${kontoId}`)[0]!.summe as number;
  const verbinden = (name: string, bankAccountId?: string) =>
    psp.speichereVerbindung("test-user", {
      ...{ provider: "klarna", name, eingabe: { schluessel: "klarna_live_api_abcdefghijkl" }, config: {}, fetchFrom: START, rhythmus: "taeglich" },
      ...(bankAccountId ? { bankAccountId } : {}),
    });

  it("übernimmt dieselbe Gebühr ohne Bestellung aus zwei Auszahlungen eines Tages", async () => {
    const id = await konto("Klarna Gebühr", 1);
    const p7 = auszahlung("P7", 9_500, [zeile("SALE", 10_000, "PURCHASE", "o7"), zeile("FEE", 500, "ADMIN_FEE")]);
    const p8 = auszahlung("P8", 9_500, [zeile("SALE", 10_000, "PURCHASE", "o8"), zeile("FEE", 500, "ADMIN_FEE")]);
    expect(await einlesen(p7, id)).toEqual({ added: 3, skipped: 0 });
    expect(await einlesen(p8, id)).toEqual({ added: 3, skipped: 0 });
    expect(await guthaben(id)).toBe(0);
    expect(await einlesen(p8, id)).toEqual({ added: 0, skipped: 3 });
  });

  it("erkennt die Zeilen im Abruf wieder, auch wenn der Bericht die einzelne Art nicht nannte", async () => {
    const id = await konto("Klarna Reklamation", 2);
    const p9 = auszahlung("P9", 9_600, [zeile("SALE", 10_000, "PURCHASE", "o9"), zeile("FEE", 400, "DISPUTE_FEE", "o1")], "K900002");
    expect(await einlesen(p9, id, { ohneEinzelart: true })).toEqual({ added: 3, skipped: 0 });
    vonKlarna = [p9];
    const { id: verbindung } = await verbinden("Reklamation", id);
    const { error, added } = await psp.abrufen("test-user", verbindung, new Date());
    expect([error, added, await guthaben(id)]).toEqual([null, 0, 0]);
  });

  it("nimmt in ein Konto nur einen Händler, aus der Datei wie aus dem Abruf", async () => {
    const id = await konto("Klarna Nord", 3);
    const verkauf = (referenz: string, haendler: string) => auszahlung(referenz, 1_000, [zeile("SALE", 1_000, "PURCHASE", referenz)], haendler);
    await einlesen(verkauf("N1", "K900003"), id);
    await expect(einlesen(verkauf("S1", "K900004"), id)).rejects.toThrow("gehört zum Klarna-Händler K900004, das Konto Klarna Nord zu K900003");
    vonKlarna = [verkauf("S1", "K900004")];
    await expect(verbinden("Süd", id)).rejects.toThrow("bekommt schon die Umsätze eines anderen Klarna-Kontos");
    // Ohne Wahl nimmt die Verbindung kein Konto mit Zeilen eines anderen Händlers, und fremde Auszahlungen lässt sie aus
    const { id: verbindung } = await verbinden("Süd");
    vonKlarna = [verkauf("S1", "K900004"), verkauf("N2", "K900003")];
    const { error, added, messages } = await psp.abrufen("test-user", verbindung, new Date());
    expect([error, added]).toEqual([null, 2]);
    expect(messages.join(" ")).toContain("auch Auszahlungen des Händlers K900003");
    expect(await sql`select name from bank_accounts where id = (select bank_account_id from psp_connections where id = ${verbindung})`).toEqual([
      { name: "Süd" },
    ]);
    expect(await sql`select count(*)::int as n from bank_transactions where bank_account_id = ${id}`).toEqual([{ n: 2 }]);
  });
});
