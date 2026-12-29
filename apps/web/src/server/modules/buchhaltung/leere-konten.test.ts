import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Saldenliste mit leeren Konten (Postgres)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("ergänzt die Konten der Kategorien und die eigenen ohne Buchung, bebuchte stehen einmal darin", async () => {
    const { ledgerRange, mitLeerenKonten, saldenliste } = await import("./index.ts");
    const { createOwnAccount } = await import("../eigene-konten/index.ts");
    await leeren(sql)`truncate own_accounts, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Testfirma', 'SKR04')`;
    await createOwnAccount("test-user", { account: "6999", name: "Software: Entwicklung", parentCategory: "software" });
    await sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-03-02', 'Eingangsrechnung', 'manuell', gen_random_uuid(), 'SKR04') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '6837', 5000, 0), (${e!.id}, '1600', 0, 5000)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
    const rows = await saldenliste(ledgerRange({ beginnMonat: 1 }, 2026));
    expect(rows.map((r) => r.account)).toEqual(["1600", "6837"]);
    const alle = await mitLeerenKonten(rows, "SKR04");
    expect(alle.filter((r) => r.account === "6837")).toEqual([rows[1]]);
    expect(alle.find((r) => r.account === "6320")).toMatchObject({ name: "Heizung", soll: 0, haben: 0, saldo: 0 });
    expect(alle.find((r) => r.account === "6999")).toMatchObject({ name: "Software: Entwicklung", saldo: 0 });
    expect(alle.map((r) => r.account)).toEqual(alle.map((r) => r.account).sort((a, b) => a.localeCompare(b)));
    expect(new Set(alle.map((r) => r.account)).size).toBe(alle.length);
  });
});
