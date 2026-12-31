import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Voraussichtliche Beiträge offener Monate mit Postgres (schaetzung.ts, § 23 Abs. 1 Satz 2 SGB IV) */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3900_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Beitragsschätzung (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const beitraege = async (monat: number) =>
    (await lohn.beitragsschaetzung(2026, monat)).map((s) => s.abrechnung && s.abrechnung.sv.arbeitnehmer + s.abrechnung.sv.arbeitgeber);

  it("rechnet in Elternzeit ohne Lohn keine Beiträge, auch ohne den Vermerk „Kein Lohn“", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.abrechnen(actor, { year: 2026, month: 6, zahltag: "2026-06-26" });
    const [juni] = await sql<{ id: string }[]>`select id from payslips`;
    await lohn.festschreiben(actor, { id: juni!.id, gegengeprueft: true }, "2026-06-26");
    // 21,15 % von der Person, 21,15 % und 2,19 % Umlagen vom Betrieb auf 3.900 €
    expect(await beitraege(9)).toEqual([1735_11]);

    await lohn.saveAbwesenheit(actor, { employeeId, art: "elternzeit", von: "2026-07-01", bis: "2026-12-31" });
    for (const m of [7, 9, 12]) expect(await beitraege(m)).toEqual([]);
    // Weihnachtsgeld in der Elternzeit ist beitragspflichtig
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "weihnachtsgeld", von: "2026-11", betrag: 1950_00 });
    expect((await beitraege(11)).every((b) => b === null || b > 0)).toBe(true);
  }, 120_000);

  it("schätzt einen Monat, in dem die Elternzeit erst beginnt, nach den Tagen mit Lohn", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.saveAbwesenheit(actor, { employeeId, art: "elternzeit", von: "2026-06-16", bis: "2026-12-31" });
    const [juni] = await beitraege(6);
    expect(juni).toBeGreaterThan(800_00);
    expect(juni).toBeLessThan(900_00);
  }, 120_000);
});
