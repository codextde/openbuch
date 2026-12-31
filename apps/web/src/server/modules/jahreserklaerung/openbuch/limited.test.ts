import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Limited (Postgres)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("speichert das Register der Zweigniederlassung, rechnet wie eine Körperschaft und sendet weder E-Bilanz noch Erklärungen", async () => {
    const { withActor } = await import("../../../db/actor.ts");
    const { openBooks, post } = await import("../../buchhaltung/index.ts");
    const { companySchema, loadCompany } = await import("../../stammdaten/index.ts");
    const { saveCompany } = await import("../../auswertungen/index.ts");
    const { ebilanzDaten } = await import("../ebilanz.ts");
    const { kapgErklaerungen } = await import("../index.ts");
    await leeren(sql)`truncate journal_lines, journal_entries, year_closings, company cascade`;
    await sql`insert into company (id, name, rechtsform, kontenrahmen, versteuerung) values (1, 'Nordlicht Ltd.', 'ltd', 'SKR04', 'soll')`;
    const register = { zweigniederlassung: "Bremen", zweigniederlassungRegistergericht: "Amtsgericht Bremen", zweigniederlassungRegisternummer: "HRB 12345" };
    await saveCompany("test-user", companySchema.parse({ ...(await loadCompany()), ...register }), "2026-02-01");
    expect(await loadCompany()).toMatchObject({ rechtsform: "ltd", bilanzAbJahr: null, ...register });
    await withActor("test-user", async (tx) =>
      post(tx, await openBooks(tx), {
        date: "2025-06-30",
        description: "Test",
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        lines: [
          { account: "1800", debit: 7_000_00, credit: 0, taxCode: null },
          { account: "4400", debit: 0, credit: 7_000_00, taxCode: null },
        ],
      }),
    );
    const { issues } = await ebilanzDaten(2025, await loadCompany());
    expect(issues.map((i) => i.text).join()).toContain("Die E-Bilanz einer Limited sendet OpenBuch nicht");
    const erklaerung = await kapgErklaerungen(2025, "2026-02-01");
    for (const form of ["kst", "gewst"] as const) expect(erklaerung?.[form].issues[0]?.text).toContain("einer Limited sendet OpenBuch nicht");
  });
});
