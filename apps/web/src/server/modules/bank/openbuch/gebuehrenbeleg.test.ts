import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Rechnung eines Dienstleisters über alle Gebühren eines Monats, vom Bankabgleich aus */

const actor = "test-user";
const CSV = [
  "balance_transaction_id,created_utc,available_on_utc,currency,gross,fee,net,reporting_category,description",
  "txn_1,2026-10-02 10:00:00,2026-10-08 00:00:00,eur,59.50,1.50,58.00,charge,Rechnung A",
  "txn_2,2026-10-20 10:00:00,2026-10-27 00:00:00,eur,119.00,2.30,116.70,charge,Rechnung B",
  "txn_3,2026-11-02 10:00:00,2026-11-08 00:00:00,eur,59.50,1.50,58.00,charge,Rechnung C",
].join("\n");

describe.skipIf(!testDatabaseUrl)("Gebührenrechnung zum Monat (Postgres)", () => {
  let bank: typeof import("../index.ts");
  let documents: typeof import("../../belege/index.ts");
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../index.ts");
    documents = await import("../../belege/index.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
    const { id } = await bank.createProviderAccount(actor, { name: "Stripe", provider: "stripe" });
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(CSV), filename: "stripe.csv" }, id);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("füllt den Beleg mit der Monatssumme nach § 13b vor und ordnet ihm beim Buchen alle Gebühren zu", async () => {
    const [gebuehr] = await sql<{ id: string }[]>`select id from bank_transactions where amount = -230`;
    expect(await bank.offeneGebuehren(gebuehr!.id)).toMatchObject({ monat: "10/2026", summe: -380, steuer: "eu" });
    const datei = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]), filename: "stripe-oktober.jpg" };
    const { id } = await documents.ladeBelegZumUmsatz(actor, gebuehr!.id, datei);
    const [doc] = await sql`select gross::int as gross, reverse_charge, document_date::text as tag, updated_at from documents where id = ${id}`;
    expect(doc).toMatchObject({ gross: 380, reverse_charge: "eu", tag: "2026-10-31" });

    await documents.bookDocumentWithTransaction(actor, { id, version: new Date(doc!.updated_at as string).toISOString(), transactionId: gebuehr!.id });
    expect((await sql`select sum(amount)::int as summe, count(*)::int as n from allocations where document_id = ${id}`)[0]).toEqual({ summe: -380, n: 2 });
    // 19 % auf 3,80 €: geschuldet und als Vorsteuer abgezogen
    const [steuer] = await sql`select sum(credit)::int as schuld, sum(debit)::int as vorsteuer from journal_lines where account in ('1577', '1787')`;
    expect(steuer).toEqual({ schuld: 72, vorsteuer: 72 });
    expect(await bank.offeneGebuehren(gebuehr!.id)).toBeNull();
  }, 30_000);
});
