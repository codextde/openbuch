import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { ohneTrigger, setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { migrationsDb } from "./test-migrationen.ts";
import { update, vorUpdate } from "./test-openbuch.ts";

// Einmalzahlungen standen vor lohn-meldungen_0002 nur in der Abrechnung. Die Migration übernimmt sie als Bezug; jede
// übernommene Zeile steht im Audit-Log.
describe.skipIf(!testDatabaseUrl)("Migration: Einmalzahlungen werden Bezüge (Postgres)", () => {
  let sql: postgres.Sql;
  let employeeId: string;

  beforeAll(async () => {
    await (await setupTestDb()).end();
    sql = await migrationsDb();
    await vorUpdate(sql, "0507_lohn_stufe_c_bestand");
    const [e] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (1, 'Max', 'Beispiel', '1980-04-12', 'beschaeftigt', 400000, '2026-10-01') returning id`;
    employeeId = e!.id;
    const [lauf] = await sql`insert into payroll_runs (year, month, zahltag) values (2026, 11, '2026-11-26') returning id`;
    const bestandteile = [
      { bezeichnung: "Gehalt", betrag: 4000_00, laufend: true },
      { bezeichnung: "Weihnachtsgeld", betrag: 1000_00, laufend: false, vorarbeitgeber: 20_000_00 },
    ];
    await ohneTrigger(sql, async (tx) => {
      await tx`insert into payslips (run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto, sv_brutto, pauschal_brutto,
        lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung, steuertage, sv_tage, stufe, gegenpruefen)
        values (${lauf!.id}, ${employeeId}, 2026, 11, '2026-11-26', '{}', ${JSON.stringify(bestandteile)}::jsonb, 500000, 500000, 500000, 0,
        0, 0, 0, 0, 0, 0, '{}', 500000, 500000, 30, 30, 'C', true)`;
    });
    await update(sql);
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("übernimmt Einmalzahlung und früheren Arbeitslohn mit Eintrag im Audit-Log", async () => {
    const angaben = await sql`select id, bezeichnung, betrag::int, von::text, intervall from openbuch_lohnangaben where employee_id = ${employeeId}`;
    expect(angaben).toMatchObject([{ bezeichnung: "Weihnachtsgeld", betrag: 1000_00, von: "2026-11-01", intervall: "einmal" }]);
    const vortraege = await sql`select id, art, werte from openbuch_lohn_vortraege where employee_id = ${employeeId}`;
    expect(vortraege).toMatchObject([{ art: "vorarbeitgeber", werte: { arbeitslohn: 20_000_00 } }]);
    const protokoll = await sql`select actor, table_name, row_id, action from audit_log where table_name in ('openbuch_lohnangaben', 'openbuch_lohn_vortraege')
      order by table_name collate "C" desc`;
    expect(protokoll).toEqual([
      { actor: "system:migration", table_name: "openbuch_lohnangaben", row_id: angaben[0]!.id, action: "INSERT" },
      { actor: "system:migration", table_name: "openbuch_lohn_vortraege", row_id: vortraege[0]!.id, action: "INSERT" },
    ]);
  });
});
