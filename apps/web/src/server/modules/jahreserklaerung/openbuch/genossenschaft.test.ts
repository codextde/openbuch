import { ebilanzPruefen } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Genossenschaft (Postgres)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  });
  afterAll(async () => {
    await sql?.end();
  });

  it.each([
    ["SKR03", "0810", "0846", "0852", "1200", "8400"],
    ["SKR04", "2901", "2930", "2937", "1800", "4400"],
  ] as const)(
    "weist Geschäftsguthaben und Ergebnisrücklagen in %s aus und sendet keine Körperschaftsteuererklärung",
    async (kr, guthaben, gesetzlich, andere, bank, erloes) => {
      const { withActor } = await import("../../../db/actor.ts");
      const { openBooks, post } = await import("../../buchhaltung/index.ts");
      const { loadCompany } = await import("../../stammdaten/index.ts");
      const { ebilanzDaten } = await import("../ebilanz.ts");
      const { kapgErklaerungen } = await import("../index.ts");
      await leeren(sql)`truncate journal_lines, journal_entries, year_closings, company cascade`;
      await sql`insert into company (id, name, rechtsform, kontenrahmen, versteuerung) values (1, 'Werkhof eG', 'eg', ${kr}, 'soll')`;
      const buche = (soll: string, haben: string, cent: number) =>
        withActor("test-user", async (tx) =>
          post(tx, await openBooks(tx), {
            date: "2025-06-30",
            description: "Test",
            sourceType: "manuell",
            sourceId: crypto.randomUUID(),
            lines: [
              { account: soll, debit: cent, credit: 0, taxCode: null },
              { account: haben, debit: 0, credit: cent, taxCode: null },
            ],
          }),
        );
      await buche(bank, guthaben, 12_000_00);
      await buche(bank, gesetzlich, 1_000_00);
      await buche(bank, andere, 500_00);
      await buche(bank, erloes, 7_000_00);
      const { daten, issues } = await ebilanzDaten(2025, await loadCompany());
      expect(issues).toEqual([]);
      const summen = ebilanzPruefen({ year: 2025, ...daten });
      expect(summen.get("bs.eqLiab.equity.subscribed.coopPartners")).toBe(12_000_00);
      expect(summen.get("bs.eqLiab.equity.revenueRes")).toBe(1_500_00);
      expect(daten.konten.find((k) => k.account === guthaben)?.name).toBe("Geschäftsguthaben der verbleibenden Mitglieder");
      const erklaerung = await kapgErklaerungen(2025, "2026-02-01");
      for (const form of ["kst", "gewst"] as const) expect(erklaerung?.[form].issues[0]?.text).toContain("einer Genossenschaft sendet OpenBuch nicht");
    },
  );
});
