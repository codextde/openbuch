import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Wohnsitz im Ausland, Freistellung und Grenzgänger aus der Schweiz mit Postgres (docs/lohn-ausland.md) */

const LENA: EmployeeInput = {
  vorname: "Lena",
  nachname: "Grenz",
  strasse: "Rheinweg 1",
  plz: "4051",
  ort: "Basel",
  geburtsdatum: "1985-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 4500_00,
  krankenversicherung: "gesetzlich",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "431143111",
  svNummer: "12120485m123",
  eintritt: "2026-09-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Lohn mit Bezug zum Ausland (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const schweiz = { art: "schweiz" as const, staat: "CH" as const, von: "2026-09-01", bis: "2026-12-31", ausgestellt: "2026-09-02" };
  const frei = { art: "dba" as const, staat: "FR" as const, grenzgaenger: true, finanzamt: "Finanzamt Lörrach", ausgestellt: "2026-09-02" };

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_lohn_ausland, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '79539', 'Lörrach', 'rechnung@example.com', '11/145/12345', 'BW', 'SKR04', 'soll', 'gmbh')`;
  });

  async function monat(month: number, fest = true) {
    const zahltag = `2026-${String(month).padStart(2, "0")}-28`;
    await lohn.abrechnen(actor, { year: 2026, month, zahltag });
    const [p] = await sql<{ id: string }[]>`select id from payslips where month = ${month} and locked_at is null`;
    if (fest) await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, zahltag);
    const [zeile] = await sql<{ lohnsteuer: number; soli: number; steuer_brutto: number; ausland: { art: string; fr?: string } | null }[]>`
      select lohnsteuer::int, soli::int, steuer_brutto::int, mitarbeiter -> 'lohn' -> 'ausland' as ausland from payslips where id = ${p!.id}`;
    return zeile!;
  }

  it("begrenzt die Lohnsteuer mit Gre-1, bis zu viele Tage ohne Rückkehr eingetragen sind, und lässt festgeschriebene Monate stehen", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, LENA);
    const id = await lohn.saveAusland(actor, { employeeId, ...schweiz });
    expect(await monat(9)).toMatchObject({ lohnsteuer: 202_50, soli: 0, steuer_brutto: 4500_00, ausland: { art: "schweiz" } });
    expect(await lohn.neuZuRechnen("2026-10-05")).toEqual([]);
    // Vier volle Monate: höchstens 20 Tage
    expect((await lohn.auslandSeite("2026-10-05")).eintraege[0]).toMatchObject({ grenze: 20, endet: null });
    await lohn.saveAusland(actor, { id, employeeId, ...schweiz, nichtrueckkehrtage: 21 });
    expect((await monat(10)).lohnsteuer).toBeGreaterThan(202_50);
    const [september] = await sql<{ lohnsteuer: number }[]>`select lohnsteuer::int from payslips where month = 9`;
    expect(september!.lohnsteuer).toBe(202_50);
    expect((await lohn.neuZuRechnen("2026-10-29")).map((k) => [k.month, k.ursache])).toEqual([[9, "daten"]]);
  });

  it("stellt frei, solange die Bescheinigung gilt, und meldet, wenn sie endete", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...LENA, plz: "68300", ort: "Saint-Louis" });
    await lohn.saveAusland(actor, { employeeId, ...frei, von: "2026-09-01", bis: "2026-10-31" });
    expect(await monat(9)).toMatchObject({ lohnsteuer: 0, soli: 0, steuer_brutto: 0, ausland: { art: "dba", fr: "FR1" } });
    await monat(10);
    expect((await lohn.auslandSeite("2026-10-05")).eintraege[0]).toMatchObject({ endet: "2026-10-31" });
    expect((await monat(11, false)).lohnsteuer).toBeGreaterThan(0);
    const punkte = await lohn.monatspruefung(2026, 11);
    expect(punkte.map((p) => p.text)).toContainEqual(expect.stringContaining("Die Bescheinigung zum Ausland galt bis 31.10.2026"));
  });

  it("rechnet eine Einmalzahlung ohne den Lohn der schon eingetragenen freigestellten Monate danach", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, LENA);
    await monat(9);
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "weihnachtsgeld", von: "2026-10", betrag: 2000_00, vorarbeitgeber: 0 });
    const voll = (await monat(10, false)).lohnsteuer;
    await lohn.saveAusland(actor, { employeeId, ...frei, von: "2026-11-01", bis: "2026-12-31" });
    const [entwurf] = await sql<{ id: string }[]>`select id from payslips where month = 10`;
    const eingetragen = async (am: string) => {
      await sql`update openbuch_lohn_ausland set created_at = ${am}, updated_at = ${am}`;
      await lohn.entwurfNeuBerechnen(actor, { id: entwurf!.id });
      return (await sql<{ lohnsteuer: number }[]>`select lohnsteuer::int from payslips where month = 10`)[0]!.lohnsteuer;
    };
    expect(await eingetragen("2026-10-05")).toBeLessThan(voll);
    // Ein Eintrag nach dem Monat der Abrechnung ändert sie nicht mehr
    expect(await eingetragen("2026-11-05")).toBe(voll);
    await lohn.festschreiben(actor, { id: entwurf!.id, gegengeprueft: true }, "2026-10-28");
    expect(await lohn.neuZuRechnen("2026-11-05")).toEqual([]);
  });

  it("mindert bei Wohnsitz in Belgien mit Bescheinigung die Lohnsteuer um 8 %, nur für das Jahr der Bescheinigung", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, LENA);
    const belgien = { ...frei, art: "belgien" as const, staat: "BE" as const, von: "2026-10-01", bis: "2026-12-31" };
    await expect(lohn.saveAusland(actor, { employeeId, ...belgien, staat: "FR" })).rejects.toThrow("Wohnsitz in Belgien");
    await expect(lohn.saveAusland(actor, { employeeId, ...belgien, bis: "2027-01-31" })).rejects.toThrow("nur für ein Kalenderjahr");
    await lohn.saveAusland(actor, { employeeId, ...belgien });
    const [september, oktober] = [await monat(9), await monat(10)];
    expect(oktober).toMatchObject({ lohnsteuer: Math.floor(september.lohnsteuer * 0.92), ausland: { art: "belgien" } });
  });

  it("lehnt eine Bescheinigung für einen halben Monat, zu lange und doppelte Einträge ab", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, LENA);
    await expect(lohn.saveAusland(actor, { employeeId, ...frei, von: "2026-01-01", bis: "2029-01-01" })).rejects.toThrow("höchstens drei Jahre");
    await expect(lohn.saveAusland(actor, { employeeId, ...schweiz, bis: "2027-01-31" })).rejects.toThrow("nur für ein Kalenderjahr");
    await expect(lohn.saveAusland(actor, { employeeId, ...frei, von: "2026-09-01", bis: "2026-10-15", finanzamt: "" })).rejects.toThrow("Finanzamt");
    await lohn.saveAusland(actor, { employeeId, ...frei, von: "2026-09-01", bis: "2026-10-15" });
    await expect(lohn.saveAusland(actor, { employeeId, art: "wohnsitz", staat: "FR", von: "2026-10-01" })).rejects.toThrow("gibt es schon einen Eintrag");
    await monat(9);
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" }).catch(() => null);
    expect(await sql`select id from payslips where month = 10`).toHaveLength(0);
  });
});
