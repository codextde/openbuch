import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GocardlessClient, MollieClient, SumupClient } from "@haben/import";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { PspAdapter } from "./adapter.ts";

/* Abruf von Mollie, SumUp und GoCardless gegen Postgres; die Clients sind nachgebaut, ihre Lesart prüft packages/import/src/openbuch/psp.test.ts */

const HEUTE = new Date();
const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString();
/** Bewegungen von vor zehn Tagen, Start des Abrufs vor zwanzig */
const [ZEIT, START] = [vor(10), vor(20).slice(0, 10)];
const eur = (value: string) => ({ currency: "EUR", value });

describe.skipIf(!testDatabaseUrl)("Mollie, SumUp und GoCardless (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  // let: Stand der ersten Auszahlung bei GoCardless
  let status = "pending";

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    psp.pspClients.mollie = () =>
      ({
        guthaben: async () => ({ id: "bal_1", currency: "EUR" }),
        bewegungen: async () => [
          {
            id: "baltr_1",
            type: "payment",
            initialAmount: eur("119.00"),
            deductions: eur("-0.35"),
            resultAmount: eur("118.65"),
            createdAt: ZEIT,
            context: { paymentId: "tr_1" },
          },
        ],
      }) satisfies MollieClient;
    psp.pspClients.sumup = () =>
      ({
        auszahlungen: async () => [
          {
            id: "1",
            type: "PAYOUT",
            amount: 9.75,
            fee: 0.25,
            date: ZEIT.slice(0, 10),
            currency: "EUR",
            status: "SUCCESSFUL",
            reference: "A1",
            transaction_code: "T1",
          },
        ],
      }) satisfies SumupClient;
    psp.pspClients.gocardless = () =>
      ({
        glaeubiger: async () => "CR1",
        auszahlungen: async () => [
          {
            id: "PO1",
            amount: 4900,
            deducted_fees: 100,
            currency: "EUR",
            created_at: ZEIT,
            payout_type: "merchant",
            status,
            posten: status === "paid" ? [{ type: "payment_paid_out", amount: "5000.0", links: { payment: "PM1" } }] : [],
          },
        ],
      }) satisfies GocardlessClient;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  const verbinden = (provider: string, token: string, config = {}, fetchFrom = START) =>
    psp.speichereVerbindung("test-user", { provider, name: provider, eingabe: { token }, config, fetchFrom, rhythmus: "taeglich" });
  const umsaetze = async (provider: string) =>
    (
      await sql`select t.amount::int as amount from bank_transactions t join bank_accounts b on b.id = t.bank_account_id where b.provider = ${provider} order by t.amount desc`
    ).map((r) => r.amount as number);
  const verbindung = async (provider: string) => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.provider === provider)!;

  it("Mollie: übernimmt Zahlung und Gebühr einmal, auch nach zwei Abrufen; das Token liegt verschlüsselt", async () => {
    await expect(verbinden("mollie", "live_abcdefghijkl")).rejects.toThrow("access_");
    await verbinden("mollie", "access_abcdefghijkl");
    const { id, accountId, keyHint } = await verbindung("mollie");
    expect([accountId, keyHint]).toEqual(["bal_1", "ijkl"]);
    expect((await psp.abrufen("test-user", id, HEUTE)).error).toBeNull();
    await psp.abrufen("test-user", id, HEUTE);
    expect(await umsaetze("mollie")).toEqual([11900, -35]);
    expect((await sql`select source_event_id from import_movements where component = 'main'`)[0]!.source_event_id).toBe("tr_1");
    const [{ ciphertext }] = (await sql`select ciphertext from psp_connections where provider = 'mollie'`) as unknown as [{ ciphertext: Uint8Array }];
    expect(Buffer.from(ciphertext).toString("utf8")).not.toContain("abcdefgh");
  });

  it("SumUp: verlangt die Händlernummer und führt das Konto nach der Auszahlung auf null", async () => {
    await expect(verbinden("sumup", "sup_sk_abcdefghijkl", { haendler: "?" })).rejects.toThrow("Händlernummer");
    await verbinden("sumup", "sup_sk_abcdefghijkl", { haendler: "mabc1" });
    const { id, accountId } = await verbindung("sumup");
    expect(accountId).toBe("MABC1");
    expect((await psp.abrufen("test-user", id, HEUTE)).error).toBeNull();
    expect(await umsaetze("sumup")).toEqual([1000, -25, -975]);
  });

  it("GoCardless: wartet auf eine Auszahlung, die noch unterwegs ist, und holt sie später", async () => {
    await expect(verbinden("gocardless", "live_abcdefghijkl", {}, "2020-01-01")).rejects.toThrow("sechs Monate");
    await verbinden("gocardless", "live_abcdefghijkl");
    const { id } = await verbindung("gocardless");
    await psp.abrufen("test-user", id, HEUTE);
    expect(await umsaetze("gocardless")).toEqual([]);
    expect((await verbindung("gocardless")).naechsterAbrufAb).toBe(ZEIT.slice(0, 10));
    status = "paid";
    expect((await psp.abrufen("test-user", id, HEUTE)).error).toBeNull();
    expect(await umsaetze("gocardless")).toEqual([5000, -100, -4900]);
  });

  it("GoCardless: eine zurückgewiesene Auszahlung zieht den Abruf nicht hinter die Frist, für die es Posten nennt", () => {
    const start = (offenSeit: string) =>
      psp.adapterFuer("gocardless")!.naechsterStart({ dateFrom: START, fetchFrom: "2020-01-01" } as never, HEUTE, { offenSeit } as never);
    expect(start(vor(30).slice(0, 10))).toBe(vor(30).slice(0, 10));
    expect(start(vor(400).slice(0, 10))).toBe(vor(180).slice(0, 10));
  });

  it("steht nur mit bekannten Feldern in der Einrichtung", () => {
    const namen = (p: string) => (psp.adapterFuer(p) as PspAdapter).felder.map((f) => f.name);
    expect([namen("mollie"), namen("sumup"), namen("gocardless")]).toEqual([["token"], ["token", "haendler"], ["token"]]);
  });
});
