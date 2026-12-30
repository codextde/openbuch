import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Dienstwagen einer Angestellten mit Sozialversicherung: Beiträge und Buchung auf eigenem Konto, und der Wagen gilt erst ab seiner Fassung */

const ANGESTELLTE: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
/** 1 % von 30.000 € = 300 €, 0,03 % × 20 km = 180 € */
const WAGEN = { listenpreis: 30_000_00, antrieb: "verbrenner" as const, entfernungKm: 20, ab: "2026-10-01", bis: null };

describe.skipIf(!testDatabaseUrl)("Dienstwagen von Angestellten (Postgres)", () => {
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
  });

  const firma = (
    kontenrahmen: string,
  ) => sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
    values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', ${kontenrahmen}, 'soll', 'gmbh')`;

  async function monat(employeeId: string, month: number) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select * from payslips where employee_id = ${employeeId} and year = 2026 and month = ${month}`;
    return p!;
  }

  it.each([
    ["SKR03", { gehalt: "4120", wagen: "4152", erloes: "8611", ust: "1776" }],
    ["SKR04", { gehalt: "6020", wagen: "6072", erloes: "4947", ust: "3806" }],
  ])("%s: Beiträge wie von Gehalt, Buchung auf dem Konto für Arbeitnehmer, Umsatzsteuer in der Voranmeldung", async (kontenrahmen, konto) => {
    await firma(kontenrahmen);
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, dienstwagen: WAGEN });
    const p = await monat(id, 10);
    expect(p).toMatchObject({ brutto: 3480_00, steuer_brutto: 3480_00, sv_brutto: 3480_00 });
    expect(p.netto - p.auszahlung).toBe(480_00);
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, "2026-12-29");
    const zeilen =
      await sql`select l.account, l.debit, l.credit, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_id = ${p.id}`;
    const zeile = (account: string) => zeilen.find((z) => z.account === account);
    expect(zeile(konto.gehalt)).toMatchObject({ debit: 3000_00 });
    expect(zeile(konto.wagen)).toMatchObject({ debit: 480_00 });
    expect(zeile(konto.erloes)).toMatchObject({ credit: 403_36, tax_code: "USt19" });
    expect(zeile(konto.ust)).toMatchObject({ credit: 76_64, tax_code: "USt19" });
    expect(await vat.computedValues({ year: 2026, month: 10 })).toMatchObject({ kz81: 403_00 });
  });

  it("gilt erst in den Monaten, für die er eingetragen ist, und bleibt bei einer späteren Gehaltserhöhung bestehen", async () => {
    await firma("SKR04");
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, dienstwagen: WAGEN }, { gueltigAb: "2026-10" });
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, dienstwagen: WAGEN, monatsgehalt: 3200_00 }, { gueltigAb: "2026-11" });
    expect((await monat(id, 9)).brutto).toBe(3000_00);
    expect((await monat(id, 10)).brutto).toBe(3480_00);
    expect((await monat(id, 11)).brutto).toBe(3680_00);
    expect((await lohn.getEmployee(id))!.dienstwagen).toMatchObject({ listenpreis: 30_000_00 });
  });

  it("korrigiert einen festgeschriebenen Monat, in dem der Wagen fehlte, mit Beiträgen und Umsatzsteuer", async () => {
    const heute = "2026-12-29";
    await firma("SKR04");
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const alt = await monat(id, 10);
    await lohn.festschreiben(actor, { id: alt.id, gegengeprueft: true }, heute);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, dienstwagen: WAGEN }, { gueltigAb: "2026-10" });
    const v = await lohn.korrekturVorschau(actor, { id: alt.id }, heute);
    expect(v).toMatchObject({ fehler: null, geaendert: true, differenz: { brutto: 480_00 } });
    expect(v.differenz!.netto - v.differenz!.auszahlung).toBe(480_00);
    expect(v.folgen.map((f) => f.titel)).toContainEqual(expect.stringMatching(/^Umsatzsteuer Oktober 2026, Dienstwagen: \+480,00/));
    await lohn.korrigieren(actor, { id: alt.id, grund: "Dienstwagen vergessen", verrechnung: "naechster_lohn", gegengeprueft: true, altBezahlt: true }, heute);
    const [p] = await sql`select brutto, sv_brutto from payslips where replaces_id = ${alt.id}`;
    expect(p).toMatchObject({ brutto: 3480_00, sv_brutto: 3480_00 });
    expect(await vat.computedValues({ year: 2026, month: 10 })).toMatchObject({ kz81: 403_00 });
    const [konto] = await sql`select sum(debit - credit)::int as saldo from journal_lines where account = '6072'`;
    expect(konto!.saldo).toBe(480_00);
  });
});
