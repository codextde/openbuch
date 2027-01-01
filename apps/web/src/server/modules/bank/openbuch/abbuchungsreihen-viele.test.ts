import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

interface Knoten {
  "Relation Name"?: string;
  "Actual Rows": number;
  "Actual Loops": number;
  "Rows Removed by Filter"?: number;
  Plans?: Knoten[];
}

/** Zeilen, die PostgreSQL für den Plan aus der Tabelle liest, auch die verworfenen */
const gelesen = (k: Knoten, tabelle: string): number =>
  (k["Relation Name"] === tabelle ? (k["Actual Rows"] + (k["Rows Removed by Filter"] ?? 0)) * k["Actual Loops"] : 0) +
  (k.Plans ?? []).reduce((summe, kind) => summe + gelesen(kind, tabelle), 0);

describe.skipIf(!testDatabaseUrl)("Regelmäßige Abbuchungen bei vielen Umsätzen (Postgres)", () => {
  const UMSAETZE = 2_000;
  let sql: postgres.Sql;
  let dbIndex: typeof import("../../../db/index.ts");
  let bank: typeof import("../index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    dbIndex = await import("../../../db/index.ts");
    bank = await import("../index.ts");
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts cascade`;
    await sql`with konto as (insert into bank_accounts (name, iban, purpose) values ('Geschäftskonto', 'DE89370400440532013000', 'geschaeft') returning id),
      abruf as (insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
        select id, 'umsatz.csv', repeat('0', 64), 'swan', ${UMSAETZE}, 0 from konto returning id, bank_account_id),
      umsatz as (insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, purpose, dedup_hash)
        select bank_account_id, id, date '2026-01-01' + n % 300, -4900, 'EUR', 'Lieferant ' || n % 100, 'Ware', 'h' || n
        from abruf, generate_series(1, ${UMSAETZE}) n returning id)
      insert into allocations (transaction_id, kind, amount) select id, 'privat', -4900 from umsatz`;
    await sql`analyze allocations, bank_transactions`;
  }, 30_000);

  afterAll(async () => {
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts cascade`;
    await sql?.end();
  });

  it("liest je Umsatz nur seine Zuordnungen und nicht die ganze Tabelle", async () => {
    const abfragen: [string, unknown[]][] = [];
    const { options } = dbIndex.hauptClient;
    options.debug = (_, abfrage, werte) => abfragen.push([abfrage, werte]);
    try {
      await bank.dauerbelegReihen("2026-12-20");
    } finally {
      options.debug = false;
    }
    const zuordnungen = abfragen.filter(([abfrage]) => abfrage.includes("from allocations"));
    expect(zuordnungen).toHaveLength(1);
    const [[abfrage, werte]] = zuordnungen as [[string, never[]]];
    const [plan] = await sql.unsafe(`explain (analyze, format json) ${abfrage}`, werte);
    expect(gelesen(plan!["QUERY PLAN"][0].Plan, "allocations")).toBeLessThan(10 * UMSAETZE);
  });
});
