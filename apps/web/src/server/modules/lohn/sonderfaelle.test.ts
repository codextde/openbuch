import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { PersonAngaben } from "../../db/openbuch/lohn.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Besondere Beschäftigungen von den Stammdaten bis zu Buchung und Lohnsteuer-Anmeldung (docs/lohn-minijob.md): kurzfristig mit 25 %
 * pauschal, weitere Beschäftigungen, Minijob nach den ELStAM und die Befreiung von der Rentenversicherung mit ihrem Datum.
 */

const AUSHILFE: EmployeeInput = {
  vorname: "Mia",
  nachname: "Aushilfe",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "2004-04-12",
  steuerId: "57549285017",
  steuerklasse: 6,
  art: "minijob",
  monatsgehalt: 400_00,
  u1Satz: 0,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const KURZ: EmployeeInput = {
  ...AUSHILFE,
  konfession: "rk",
  gruppe: "kurzfristig",
  kurzfristig: { berufsmaessig: "nein", landwirtschaft: false, sofort: false },
  pauschsteuer: false,
  monatsgehalt: 2100_00,
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  eintritt: "2026-10-05",
  austritt: "2026-10-16",
};

describe.skipIf(!testDatabaseUrl)("Besondere Beschäftigungen (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let angabenSchema: typeof import("./lohndaten.ts")["personAngabenSchema"];
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    ({ personAngabenSchema: angabenSchema } = await import("./lohndaten.ts"));
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company, openbuch_einstellungen cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const angaben = (werte: Partial<PersonAngaben>) => ({ angaben: angabenSchema.parse(werte) });
  const vorschau = async (id: string, month: number, year = 2026) => {
    const e = (await lohn.monatsuebersicht(year, month)).zeilen.find((z) => z.employee.id === id);
    return e!.vorschau!;
  };
  async function abgerechnet(id: string, month: number, year = 2026) {
    await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select * from payslips where employee_id = ${id} and year = ${year} and month = ${month}`;
    return p!;
  }

  it("kurzfristig mit 25 %: bucht Aushilfslohn und Steuer, meldet sie in Kz 41 und 47", async () => {
    await lohn.saveLohnbetrieb(actor, { kirchePauschal: "vereinfacht" });
    const id = await lohn.saveEmployee(actor, null, { ...KURZ, pauschal: 25 });
    const p = await abgerechnet(id, 10);
    // 12 von 31 Kalendertagen: 2.100 € × 12 / 31 = 812,90 €; 25 % = 203,22 €, Soli 11,17 €, 7 % Kirchensteuer in Bremen 14,22 €
    expect(p).toMatchObject({ brutto: 812_90, netto: 812_90, lohnsteuer: 0, sv_arbeitnehmer: 0, pauschsteuer: 0 });
    expect(p.mitarbeiter).toMatchObject({ personengruppe: "110", beitragsgruppen: "0000" });
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, "2026-12-29");
    const buchung = await sql`select l.account, l.debit::int - l.credit::int as saldo from journal_lines l order by account`;
    const steuer = 203_22 + 11_17 + 14_22;
    expect(Object.fromEntries(buchung.map((z) => [z.account, z.saldo]))).toEqual({
      "3720": -812_90,
      "3730": -steuer,
      "3740": -p.sv_arbeitgeber,
      "6030": 812_90,
      "6040": steuer,
      "6110": Number(p.sv_arbeitgeber),
    });
    const lsta = await lohn.lstaOverview({ year: 2026, zeitraum: 10 }, "2026-11-05");
    expect(lsta.kennzahlen).toMatchObject({ kz41: 203_22, kz47: 14_22, kz48: 203_22, kz83: steuer });
  });

  it("zählt frühere kurzfristige Beschäftigungen: hier im Betrieb und bei anderen", async () => {
    const frueher = await lohn.saveEmployee(actor, null, { ...KURZ, eintritt: "2026-06-01", austritt: "2026-07-31", monatsgehalt: 500_00 });
    const id = await lohn.saveEmployee(actor, null, { ...KURZ, eintritt: "2026-10-01", austritt: "2026-10-31" });
    expect((await lohn.mitarbeiterSeite(id))!.kurzfristigVorher).toEqual([{ von: "2026-06-01", bis: "2026-07-31", arbeitstage: 45 }]);
    expect(await vorschau(id, 10)).toMatchObject({ ok: true });
    const extern = { arbeitgeber: "Gasthof", art: "kurzfristig" as const, von: "2026-08-01", bis: "2026-08-31", entgelt: 0, arbeitstage: 21 };
    await lohn.saveEmployee(actor, id, { ...KURZ, eintritt: "2026-10-01", austritt: "2026-10-31" }, angaben({ weitere: [extern] }));
    expect(await vorschau(id, 10)).toMatchObject({ ok: false, meldung: expect.stringContaining("120 Kalendertage") });
    expect(frueher).not.toBe(id);
  });

  it("zählt von einer Beschäftigung über Neujahr nur den Teil im neuen Jahr", async () => {
    await lohn.saveEmployee(actor, null, { ...KURZ, eintritt: "2025-12-01", austritt: "2026-01-31", monatsgehalt: 500_00 });
    const id = await lohn.saveEmployee(actor, null, { ...KURZ, eintritt: "2026-10-01", austritt: "2026-12-04", monatsgehalt: 500_00 });
    // Im Januar 22 Arbeitstage, nicht 45 seit Dezember: Mit den 47 der neuen sind es 69 von 70
    expect((await lohn.mitarbeiterSeite(id))!.kurzfristigVorher).toEqual([{ von: "2026-01-01", bis: "2026-01-31", arbeitstage: 22 }]);
    expect(await vorschau(id, 10)).toMatchObject({ ok: true });
  });

  it("nimmt für 25 % pauschal den Durchschnitt der ganzen Beschäftigung aus den Abrechnungen", async () => {
    const id = await lohn.saveEmployee(actor, null, {
      ...{ ...KURZ, pauschal: 25, monatsgehalt: 1, stundenlohn: 18_00, eintritt: "2026-10-22", austritt: "2026-11-11" },
    });
    const stunden = (von: string, menge: number) => lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "stunden", von, menge });
    await stunden("2026-10", 60_00);
    expect(await abgerechnet(id, 10)).toMatchObject({ brutto: 1080_00, pauschal_brutto: 1080_00 });
    // 1.080 € im Oktober und 1.179 € sind 150,60 € je Arbeitstag, mit 1.170 € genau 150 €
    await stunden("2026-11", 65_50);
    expect(await vorschau(id, 11)).toMatchObject({ ok: false, meldung: expect.stringContaining("150,60") });
  });

  it("übernimmt die Befreiung von der Rentenversicherung nur, wenn die Pause kürzer als zwei Monate war", async () => {
    const neu = async (austritt: string, eintritt: string) => {
      const id = await lohn.saveEmployee(actor, null, { ...AUSHILFE, austritt }, angaben({ rvAntragAm: "2026-01-10" }));
      const wieder = await lohn.wiedereinstellen(actor, { id, eintritt });
      const seite = (await lohn.mitarbeiterSeite(wieder))!;
      return [seite.angaben!.rvAntragAm, (await abgerechnet(wieder, 10)).sv.rv.an];
    };
    // Geringfügigkeits-Richtlinien 2026, Beispiel 54 a und b; 400 € × 3,6 %
    expect(await neu("2026-07-31", "2026-10-01")).toEqual([null, 14_40]);
    expect(await neu("2026-07-16", "2026-09-15")).toEqual(["2026-01-10", 0]);
  });

  it("löst ein Minijob anderswo den nächsten ab, bleibt dieser hier einer", async () => {
    const weiterer = (arbeitgeber: string, von: string, bis: string | null, entgelt: number) => ({
      ...{ arbeitgeber, art: "minijob" as const, von, bis, entgelt, arbeitstage: null, kvFrei: null },
    });
    const weitere = [weiterer("Bäckerei Korn", "2026-03-01", "2026-10-15", 280_00), weiterer("Café Mole", "2026-10-16", null, 290_00)];
    const id = await lohn.saveEmployee(actor, null, { ...AUSHILFE, monatsgehalt: 300_00 }, angaben({ weitere }));
    expect(await vorschau(id, 10)).toMatchObject({ ok: true, brutto: 300_00 });
  });

  it("zwei Minijobs über der Grenze: erst abgelehnt, als versicherungspflichtig mit 20 % pauschal gerechnet", async () => {
    const weitere = [{ arbeitgeber: "Bäckerei Korn", art: "minijob" as const, von: "2026-03-01", bis: null, entgelt: 350_00, arbeitstage: null }];
    const id = await lohn.saveEmployee(actor, null, AUSHILFE, angaben({ weitere, kinder: [], elternteil: true }));
    expect(await vorschau(id, 2)).toMatchObject({ ok: true });
    expect(await vorschau(id, 10)).toMatchObject({ ok: false, meldung: expect.stringContaining("750,00") });
    await lohn.saveEmployee(
      actor,
      id,
      {
        ...AUSHILFE,
        art: "beschaeftigt",
        pauschal: 20,
        krankenkasse: "BARMER",
        krankenkasseBetriebsnummer: "42938966",
        zusatzbeitrag: 290,
        u1Satz: 160,
        u2Satz: 44,
      },
      { gueltigAb: "2026-03", ...angaben({ weitere, kinder: [], elternteil: true }) },
    );
    const p = await abgerechnet(id, 10);
    expect(p).toMatchObject({ lohnsteuer: 0, brutto: 400_00, steuer_brutto: 0 });
    expect(p.sv.bemessung.arbeitnehmer).not.toBeNull();
    expect(p.bestandteile[0].pauschal).toMatchObject({ satz: 2000, lohnsteuer: 80_00 });
    expect(p.mitarbeiter.lohn.mehrfach.arbeitgeber).toEqual(["Bäckerei Korn"]);
  });

  it("Befreiung von der Rentenversicherung ab dem Monat des Antrags, nach der Aufhebung wieder mit Beitrag", async () => {
    const id = await lohn.saveEmployee(actor, null, AUSHILFE, angaben({ rvAntragAm: "2026-03-20", rvAufhebungAm: "2026-09-02" }));
    const eigener = async (month: number) => (await abgerechnet(id, month)).sv.rv.an;
    // 400 € × 3,6 %
    expect(await eigener(2)).toBe(14_40);
    expect(await eigener(3)).toBe(0);
    expect(await eigener(9)).toBe(0);
    expect(await eigener(10)).toBe(14_40);
    // Das Formular zeigt den Stand von heute; er wird nicht zur Lohndaten-Änderung
    const [fassung] = await sql`select (werte->>'rvBefreit')::boolean as befreit from openbuch_mitarbeiter_versionen where employee_id = ${id}`;
    expect(fassung).toEqual({ befreit: false });
  });

  it("Minijob nach den ELStAM in Steuerklasse VI", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...AUSHILFE, monatsgehalt: 600_00, pauschsteuer: false });
    const p = await abgerechnet(id, 10);
    expect(p.lohnsteuer).toBeGreaterThan(0);
    expect(p).toMatchObject({ steuer_brutto: 600_00, pauschsteuer: 0 });
  });
});
