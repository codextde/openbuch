import { OHNE_WAGENZUSATZ } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Elektroauto, einzelne Fahrten, Fahrtenbuch, Nutzungsentgelt und Fahrrad von den Stammdaten bis zu Buchung, Voranmeldung und Bescheinigung */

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
  monatsgehalt: 4000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const WAGEN = { listenpreis: 40_000_00, antrieb: "verbrenner" as const, entfernungKm: 25, ab: "2026-01-01", bis: null };
const ZUSATZ = { ...OHNE_WAGENZUSATZ, satz: 100 as const };
const HEUTE = "2026-12-29";

describe.skipIf(!testDatabaseUrl)("Dienstwagen und Fahrrad im Lohn (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let vat: typeof import("../umsatzsteuer/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    vat = await import("../umsatzsteuer/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const abrechnen = async (month: number) => lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
  const abrechnung = async (employeeId: string, month: number) => {
    const [p] = await sql`select * from payslips p where employee_id = ${employeeId} and month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  const fahrten = (employeeId: string, month: number, tage: number[], km: { kmPrivat?: number; kmWege?: number } = {}) =>
    lohn.saveDienstwagenFahrten(actor, { employeeId, year: 2026, month, tage, ...km });
  const saldo = async (konto: string) => {
    const [z] = await sql`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account = ${konto}`;
    return z!.saldo;
  };

  it("Elektroauto mit 15 % für die Wege und Nutzungsentgelt: Umsatz aus dem vollen Listenpreis, Zeile 18 der Bescheinigung", async () => {
    const zusatz = { ...ZUSATZ, anschaffung: "2026-01-01", satz: 25 as const, pauschal15: true, nutzungsentgelt: 50_00 };
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, dienstwagen: { ...WAGEN, antrieb: "elektro", zusatz } });
    await abrechnen(10);
    const p = await abrechnung(id, 10);
    // 1 % von 10.000 € abzüglich 50 €; 0,03 % × 25 km sind 75 €, ganz unter der Entfernungspauschale von 142,50 €
    expect(p).toMatchObject({ brutto: 4125_00, steuer_brutto: 4050_00, sv_brutto: 4050_00 });
    expect(p.netto - p.auszahlung).toBe(125_00 + 50_00);
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, HEUTE);
    // 400 € und 300 € aus dem vollen Listenpreis
    expect(await vat.computedValues({ year: 2026, month: 10 })).toMatchObject({ kz81: 588_00 });
    expect([await saldo("6072"), await saldo("4947"), await saldo("6039")]).toEqual([650_00, -588_24, 11_86]);
    const [summe] = await sql`select sum(debit - credit)::int as saldo from journal_lines`;
    expect(summe!.saldo).toBe(0);
  });

  it("Einzelbewertung: ohne Tage keine Abrechnung, mit Tagen je Fahrt, höchstens 180 im Jahr; festgeschrieben gesperrt", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, dienstwagen: { ...WAGEN, zusatz: { ...ZUSATZ, wege: "fahrten" } } });
    expect((await abrechnen(10)).fehler).toMatchObject([{ meldung: expect.stringContaining("Tage mit einem Weg zur Arbeit") }]);
    await fahrten(id, 10, [5, 6, 7, 5]);
    await abrechnen(10);
    // Drei Tage zu 20 €
    expect((await abrechnung(id, 10)).brutto).toBe(4460_00);
    await fahrten(id, 10, []);
    expect((await abrechnung(id, 10)).brutto).toBe(4400_00);
    for (let m = 1; m <= 9; m++)
      await fahrten(
        id,
        m,
        Array.from({ length: m === 9 ? 19 : 20 }, (_, i) => i + 1),
      );
    await fahrten(id, 10, [1, 2, 3]);
    expect((await abrechnung(id, 10)).brutto).toBe(4420_00);
    await lohn.festschreiben(actor, { id: (await abrechnung(id, 10)).id, gegengeprueft: true }, HEUTE);
    await expect(fahrten(id, 10, [1])).rejects.toThrow("festgeschrieben");
    await expect(fahrten(id, 2, [30])).rejects.toThrow("gibt es im Monat nicht");
    // Die Methode gilt für das ganze Jahr
    await expect(lohn.saveEmployee(actor, id, { ...PERSON, dienstwagen: WAGEN }, { gueltigAb: "2026-11" })).rejects.toThrow("ganze Jahr 2026");
    await lohn.saveEmployee(actor, id, { ...PERSON, dienstwagen: WAGEN }, { gueltigAb: "2027-01" });
  });

  it("Fahrtenbuch: erst vorläufig, nach der Jahresabrechnung kommen die Monate zur Korrektur", async () => {
    const buch = (kosten: number | null, netto: number | null) => ({ ...WAGEN, zusatz: { ...ZUSATZ, fahrtenbuch: { kosten, netto } } });
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, dienstwagen: buch(null, null) });
    await fahrten(id, 10, [], { kmPrivat: 300, kmWege: 500 });
    await abrechnen(10);
    const p = await abrechnung(id, 10);
    // 800 km zu 0,001 % von 40.000 €
    expect(p.brutto).toBe(4320_00);
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, HEUTE);
    await lohn.saveEmployee(actor, id, { ...PERSON, dienstwagen: buch(50_00, 42_00) }, { gueltigAb: "2026-01" });
    const zeile = (await lohn.monatsuebersicht(2026, 10)).zeilen[0]!;
    expect(zeile.payslips[0]!.ueberholt).toBe(true);
    expect(await lohn.korrekturVorschau(actor, { id: p.id }, HEUTE)).toMatchObject({ fehler: null, differenz: { brutto: 80_00 } });
  });

  it("Fahrrad gegen Lohn und zusätzlich zum Lohn", async () => {
    const rad = { bezeichnung: "Pedelec", preis: 3999_00, ab: "2026-10-15", zusaetzlich: false, umwandlung: 100_00 };
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, fahrraeder: [rad] });
    await abrechnen(10);
    const p = await abrechnung(id, 10);
    expect(p).toMatchObject({ brutto: 3909_00, steuer_brutto: 3909_00, sv_brutto: 3909_00 });
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, HEUTE);
    // 1 % der Preisempfehlung von 3.900 € mit Umsatzsteuer
    expect(await vat.computedValues({ year: 2026, month: 10 })).toMatchObject({ kz81: 32_00 });
    await lohn.saveEmployee(actor, id, { ...PERSON, fahrraeder: [{ ...rad, zusaetzlich: true, umwandlung: 0 }] }, { gueltigAb: "2026-11" });
    await abrechnen(11);
    expect(await abrechnung(id, 11)).toMatchObject({ brutto: 4000_00 });
    await expect(lohn.saveEmployee(actor, id, { ...PERSON, fahrraeder: [{ ...rad, zusaetzlich: true }] })).rejects.toThrow("§ 8 Abs. 4 EStG");
  });
});
