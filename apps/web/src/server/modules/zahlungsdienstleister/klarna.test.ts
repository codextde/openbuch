import type { KlarnaAuszahlung, KlarnaClient } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { PspAdapter } from "./adapter.ts";

/* Abruf von Klarna gegen Postgres; der Client ist nachgebaut, seine Lesart prüft packages/import/src/openbuch/klarna.test.ts */

const HEUTE = new Date();
const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString();
const START = vor(20).slice(0, 10);
const SCHLUESSEL = "klarna_live_api_abcdefghijkl";

const auszahlung = (referenz: string, zeit: string, betrag: number, gebuehr: number, mehr: Partial<KlarnaAuszahlung> = {}): KlarnaAuszahlung => {
  const zeile = { einzelart: "", steuer: 0, bestellung: `o-${referenz}`, nummer: `B-${referenz}`, zeit };
  return {
    ...{ referenz, haendler: "K900001", zeit, waehrung: "EUR", abrechnung: "NET", auszahlung: betrag - gebuehr, steuer: 0, steuerErstattung: 0 },
    ...{ einbehalten: 0, freigegeben: 0, verrechnet: 0, kopfsumme: null },
    zeilen: [
      { ...zeile, art: "SALE", betrag },
      { ...zeile, art: "FEE", betrag: gebuehr },
    ],
    ...mehr,
  };
};

describe.skipIf(!testDatabaseUrl)("Klarna (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  // let: was die Schnittstelle gerade nennt
  let auszahlungen = [auszahlung("900001", vor(10), 11_900, 357)];

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    psp.klarnaZugriff.client = () =>
      ({
        liste: async () => auszahlungen.map((a) => ({ ...{ payment_reference: a.referenz, payout_date: a.zeit, merchant_id: "K900001" } })) as never,
        auszahlungen: async () => auszahlungen,
      }) satisfies KlarnaClient;
  });
  afterAll(async () => {
    await sql?.end();
  });

  const verbinden = (schluessel: string, config = {}) =>
    psp.speichereVerbindung("test-user", { provider: "klarna", name: "Klarna", eingabe: { schluessel }, config, fetchFrom: START, rhythmus: "taeglich" });
  const umsaetze = async () =>
    (
      await sql`select t.amount::int as amount from bank_transactions t join bank_accounts b on b.id = t.bank_account_id where b.provider = 'klarna' order by t.id`
    ).map((r) => r.amount as number);
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.provider === "klarna")!;

  it("nimmt nur einen echten Schlüssel und legt ihn verschlüsselt ab", async () => {
    await expect(verbinden("klarna_test_api_abcdefghijkl")).rejects.toThrow("Testumgebung");
    await expect(verbinden("geheimes-passwort")).rejects.toThrow("klarna_live_api_");
    await verbinden(SCHLUESSEL);
    const { accountId, keyHint } = await verbindung();
    expect([accountId, keyHint]).toEqual(["K900001", "ijkl"]);
    const [{ ciphertext }] = (await sql`select ciphertext from psp_connections where provider = 'klarna'`) as unknown as [{ ciphertext: Uint8Array }];
    expect(Buffer.from(ciphertext).toString("utf8")).not.toContain("abcdefgh");
  });

  it("übernimmt jede Auszahlung einmal, auch wenn sie im nächsten Abruf wieder vorkommt", async () => {
    const { id } = await verbindung();
    expect((await psp.abrufen("test-user", id, HEUTE)).error).toBeNull();
    expect((await umsaetze()).toSorted((a, b) => b - a)).toEqual([11_900, -357, -11_543]);
    auszahlungen = [...auszahlungen, auszahlung("900002", vor(3), 5_000, 150, { einbehalten: 1_000, auszahlung: 3_850 })];
    expect((await psp.abrufen("test-user", id, HEUTE)).error).toBeNull();
    const alle = await umsaetze();
    expect(alle).toHaveLength(6);
    // Einbehalten: 10,00 € bleiben beim Anbieter stehen
    expect(alle.reduce((s, n) => s + n, 0)).toBe(1_000);
    expect(await sql`select anbieter from abruf_laeufe where anbieter = 'klarna'`).not.toHaveLength(0);
  });

  it("lässt eine Auszahlung draußen, deren Summe nicht stimmt, und meldet sie", async () => {
    const vorher = await umsaetze();
    auszahlungen = [auszahlung("900003", vor(2), 2_000, 60, { auszahlung: 1_000 })];
    const { id } = await verbindung();
    const { messages } = await psp.abrufen("test-user", id, new Date(HEUTE.getTime() + 60_000));
    expect(messages.join(" ")).toContain("900003");
    expect(await umsaetze()).toEqual(vorher);
  });

  it("nimmt kurz nach Mitternacht eine Auszahlung des neuen Tages an", async () => {
    const vorher = await umsaetze();
    const gestern = vor(1).slice(0, 10);
    auszahlungen = [auszahlung("900004", `${gestern}T23:10:00Z`, 3_000, 90)];
    const { id } = await verbindung();
    expect((await psp.abrufen("test-user", id, new Date(`${gestern}T23:30:00Z`))).error).toBeNull();
    expect((await umsaetze()).toSorted((a, b) => a - b)).toEqual([...vorher, 3_000, -90, -2_910].toSorted((a, b) => a - b));
    // Noch einer in derselben Sekunde ist eine eigene Lieferung
    auszahlungen = [auszahlung("900005", `${gestern}T23:20:00Z`, 1_000, 30)];
    expect((await psp.abrufen("test-user", id, new Date(`${gestern}T23:30:00.500Z`))).error).toBeNull();
    expect(await umsaetze()).toHaveLength(vorher.length + 6);
  });

  it("steht mit bekannten Feldern in der Einrichtung", () => {
    expect((psp.adapterFuer("klarna") as PspAdapter).felder.map((f) => f.name)).toEqual(["schluessel", "benutzer"]);
  });
});
