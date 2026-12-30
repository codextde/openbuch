import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Wiederkehrende Bezüge, das Kalenderjahr eines Minijobs, pauschale Steuer und Zuschläge bis Meldung und Buchung */

const PERSON: EmployeeInput = {
  vorname: "Max",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "80331",
  ort: "München",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 1950_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const MINIJOB: EmployeeInput = { ...PERSON, art: "minijob", monatsgehalt: 500_00, u1Satz: 80, u2Satz: 22, arbeitszeit: [300, 300, 0, 0, 0, 0, 0] };

describe.skipIf(!testDatabaseUrl)("Regelmäßiges Entgelt und besondere Bezüge (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let meldungen: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-12-29";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    meldungen = await import("../sv-meldungen/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_lohnarten, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company,
      openbuch_einstellungen, openbuch_krankenkassen cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '80331', 'München', 'rechnung@example.com', '143/123/12345', 'BY', 'SKR03', 'soll', 'gmbh')`;
  });

  async function monat(month: number) {
    const { fehler } = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select p.* from payslips p where month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return { p: p!, fehler };
  }
  const fest = async (month: number) => lohn.festschreiben(actor, { id: (await monat(month)).p.id, gegengeprueft: true }, heute);

  it("zählt eine jährliche Zahlung zum regelmäßigen Entgelt: kein Midijob mehr", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    expect((await monat(1)).p).toMatchObject({ sv_arbeitnehmer: 407_85, sv_arbeitgeber: 456_47 });
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "weihnachtsgeld", von: "2026-11", intervall: "jaehrlich", betrag: 1950_00 });
    await sql`delete from payslips`;
    expect((await monat(1)).p).toMatchObject({ sv_arbeitnehmer: 412_43, sv_arbeitgeber: 455_14 });
  });

  it("lässt einen Minijob über den Monat hinaus schwanken, solange das Jahr reicht", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...MINIJOB, stundenlohn: 15_00, arbeitszeit: [400, 400, 0, 0, 0, 0, 0] });
    const stunden = (von: string, menge: number) => lohn.saveLohnangabe(actor, { employeeId, lohnart: "stunden", von, menge });
    await stunden("2026-01", 46_00);
    const { p } = await monat(1);
    expect(p).toMatchObject({ brutto: 690_00, sv_brutto: 690_00 });
    expect(p.hinweise.join(" ")).toContain("Dieser Monat liegt über");
    await fest(1);
    // Acht Stunden in der Woche sind 520 € im Monat: 690 € und zehnmal 520 € lassen im Februar noch 1.346 € zu
    await stunden("2026-02", 89_00);
    expect((await monat(2)).p.brutto).toBe(1335_00);
    await sql`delete from payslips where locked_at is null`;
    await sql`update openbuch_lohnangaben set menge = 9000 where von = '2026-02-01'`;
    expect((await monat(2)).fehler[0]!.meldung).toMatch(/7\.240,00/);
  });

  it("rechnet, meldet und bucht 25 % Pauschalsteuer neben einem Minijob", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, MINIJOB);
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "erholungsbeihilfe", von: "2026-01", betrag: 156_00 });
    await fest(1);
    const { p } = await monat(1);
    expect(p).toMatchObject({ brutto: 656_00, sv_brutto: 500_00, pauschsteuer: 10_00 });
    expect((await lohn.lstaOverview({ year: 2026, zeitraum: 1 }, heute)).kennzahlen).toMatchObject({ kz41: 39_00, kz49: { lfdJahr: 2_14 }, kz83: 41_14 });
    const zeilen = await sql`select account, debit::int, credit::int from journal_lines order by account`;
    expect(zeilen.filter((z) => z.account === "1741")).toEqual([{ account: "1741", debit: 0, credit: 41_14 }]);
    expect(zeilen.reduce((s, z) => s + z.debit - z.credit, 0)).toBe(0);
    expect(zeilen.some((z) => z.debit === 41_14)).toBe(true);
  });

  it("teilt einen Nachtzuschlag auf und meldet den freien Teil nur der Unfallversicherung", async () => {
    // 40 € Grundlohn je Stunde: 6.960 € durch das 4,35fache von 40 Stunden
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 6960_00 });
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "nachtzuschlag", von: "2026-01", menge: 20_00 });
    const { p } = await monat(1);
    expect(p).toMatchObject({ brutto: 7160_00, steuer_brutto: 6960_00, sv_brutto: 7035_00 });
    await fest(1);
    await lohn.saveEmployee(actor, employeeId, { ...PERSON, monatsgehalt: 6960_00, austritt: "2026-01-31" });
    const uv = (await meldungen.ausfuellliste(2026, 12, heute)).meldungen.find((m) => m.gegenstand.startsWith("uv"));
    expect(uv?.abschnitte.flatMap((a) => a.felder).find((f) => f.name.includes("Unfallversicherung in Euro"))?.wert).toBe("7160");
  });
});
