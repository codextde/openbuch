import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Lohndaten mit Beginn (lohndaten.ts) und was die Abrechnung daraus macht: ein alter Monat rechnet mit seinen Daten, Kinder
 * zählen nach Geburtsdatum, Vermerke halten den Lohnlauf an, ein Minijob darf ausnahmsweise über die Grenze.
 */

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
  monatsgehalt: 3500_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const AUSHILFE: EmployeeInput = { ...ANGESTELLTE, vorname: "Mia", nachname: "Aushilfe", steuerId: "57549285017", art: "minijob", monatsgehalt: 600_00 };

describe.skipIf(!testDatabaseUrl)("Lohndaten mit Beginn (Postgres)", () => {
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

  async function monat(employeeId: string, month: number, year = 2026) {
    await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select p.* from payslips p where employee_id = ${employeeId} and year = ${year} and month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p;
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, "2026-12-29");
  const fassungen = (id: string) => sql`select gueltig_ab::text as ab, (werte->>'monatsgehalt')::int as gehalt, werte->>'krankenkasse' as kasse
    from openbuch_mitarbeiter_versionen where employee_id = ${id} order by gueltig_ab`;

  it("rechnet jeden Monat mit den Daten, die in ihm gelten", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, monatsgehalt: 4000_00 }, { gueltigAb: "2026-10" });
    expect((await monat(id, 9))!.brutto).toBe(3500_00);
    expect((await monat(id, 10))!.brutto).toBe(4000_00);
    // Die Zeile zeigt den laufenden Monat
    expect((await lohn.getEmployee(id))!.monatsgehalt).toBe(4000_00);
    expect(await sql`select monatsgehalt from employees`).toEqual([{ monatsgehalt: 4000_00 }]);
  });

  it("trägt eine Änderung in spätere Fassungen weiter, bis eine den Wert selbst setzt", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const mitKasse = { ...ANGESTELLTE, krankenkasse: "BARMER", krankenkasseBetriebsnummer: "42938966" };
    await lohn.saveEmployee(actor, id, mitKasse, { gueltigAb: "2026-07" });
    await lohn.saveEmployee(actor, id, { ...mitKasse, monatsgehalt: 5000_00 }, { gueltigAb: "2026-11" });
    // Rückwirkend ab April mehr Gehalt: gilt auch ab Juli, aber nicht ab November; die alte Kasse kommt nicht zurück
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, monatsgehalt: 3800_00 }, { gueltigAb: "2026-04" });
    expect(await fassungen(id)).toEqual([
      { ab: "2026-01-01", gehalt: 3500_00, kasse: "Techniker Krankenkasse" },
      { ab: "2026-04-01", gehalt: 3800_00, kasse: "Techniker Krankenkasse" },
      { ab: "2026-07-01", gehalt: 3800_00, kasse: "BARMER" },
      { ab: "2026-11-01", gehalt: 5000_00, kasse: "BARMER" },
    ]);
  });

  it("berichtigt ohne Beginn die Fassung von heute; ein Mitarbeiter ohne Fassung bekommt die erste ab dem Eintritt", async () => {
    const [alt] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (7, 'Jan', 'Alt', '1980-01-01', 'minijob', 50000, '2025-03-15') returning id`;
    expect((await lohn.getEmployee(alt!.id))!.uebergangsbereich).toBe(true);
    const e = (await lohn.getEmployee(alt!.id))!;
    await lohn.saveEmployee(actor, alt!.id, { ...e, monatsgehalt: 520_00 }, { gueltigAb: "2026-02" });
    expect((await fassungen(alt!.id)).map((f) => [f.ab, f.gehalt])).toEqual([
      ["2025-03-01", 500_00],
      ["2026-02-01", 520_00],
    ]);
    await lohn.saveEmployee(actor, alt!.id, { ...e, monatsgehalt: 530_00 });
    expect((await fassungen(alt!.id)).map((f) => f.gehalt)).toEqual([500_00, 530_00]);
  });

  it("zeigt an einer festgeschriebenen Abrechnung, dass eine rückwirkende Änderung sie ändert", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const p = await monat(id, 10);
    await fest(p!.id);
    const stand = async () => (await lohn.monatsuebersicht(2026, 10)).zeilen[0]!.payslips[0]!.ueberholt;
    expect(await stand()).toBe(false);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, monatsgehalt: 4000_00 }, { gueltigAb: "2026-11" });
    expect(await stand()).toBe(false);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, steuerklasse: 3, monatsgehalt: 4000_00 }, { gueltigAb: "2026-10" });
    expect(await stand()).toBe(true);
    // Nach dem Storno rechnet der neue Entwurf mit den Daten des Monats
    await lohn.stornieren(actor, { id: p!.id }, "2026-12-29");
    expect((await monat(id, 10))!.mitarbeiter.lohn).toMatchObject({ steuerklasse: 3, monatsgehalt: 3500_00 });
  });

  it("vergleicht festgeschriebene Monate aus der Zeit vor den Fassungen nicht mit den Daten von heute", async () => {
    const [alt] =
      await sql`insert into employees (personalnummer, vorname, nachname, strasse, plz, ort, geburtsdatum, steuer_id, iban, art, monatsgehalt, eintritt)
      values (7, 'Jan', 'Alt', 'Lindenweg 1', '28195', 'Bremen', '1980-01-01', '57549285017', 'DE89370400440532013000', 'minijob', 50000, '2025-01-01')
      returning id`;
    const id = alt!.id as string;
    await fest((await monat(id, 8))!.id);
    // So änderte sich ein Gehalt vor der Umstellung: nur in der Zeile
    await sql`update employees set monatsgehalt = 52000`;
    const stand = async () => (await lohn.monatsuebersicht(2026, 8)).zeilen[0]!.payslips[0]!.ueberholt;
    expect(await stand()).toBe(false);
    // Die erste Änderung mit Beginn legt die Fassungen an; der August behält seine Daten
    await lohn.saveEmployee(actor, id, { ...(await lohn.getEmployee(id))!, monatsgehalt: 540_00 }, { gueltigAb: "2026-11" });
    expect((await fassungen(id)).map((f) => [f.ab, f.gehalt])).toEqual([
      ["2025-01-01", 500_00],
      ["2026-09-01", 520_00],
      ["2026-11-01", 540_00],
    ]);
    expect(await stand()).toBe(false);
  });

  it("rechnet ein neues Beschäftigungsverhältnis mit Pflegeversicherung erst, wenn die Frage nach Kindern beantwortet ist", async () => {
    // Minijob aus der Zeit vor der Erfassung: weder Kinder noch Zuschlag
    const [alt] =
      await sql`insert into employees (personalnummer, vorname, nachname, strasse, plz, ort, geburtsdatum, steuer_id, iban, art, monatsgehalt, eintritt)
      values (7, 'Jan', 'Alt', 'Lindenweg 1', '28195', 'Bremen', '1980-01-01', '57549285017', 'DE89370400440532013000', 'minijob', 50000, '2025-01-01')
      returning id`;
    const id = alt!.id as string;
    const angestellt = { ...ANGESTELLTE, vorname: "Jan", nachname: "Alt", monatsgehalt: 3000_00, kinderlosenzuschlag: false, eintritt: "2025-01-01" };
    await lohn.saveEmployee(actor, id, angestellt, { gueltigAb: "2026-10" });
    const r = await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-26" });
    expect(r).toMatchObject({ angelegt: 0, fehler: [expect.objectContaining({ meldung: expect.stringContaining("ob die Person Kinder hat") })] });
    expect((await lohn.monatspruefung(2026, 10))[0]).toMatchObject({ schwere: "sperrt", text: expect.stringContaining("ob die Person Kinder hat") });
    await lohn.saveEmployee(actor, id, angestellt, { angaben: { kinder: [] } });
    // 1,8 % und 0,6 % Zuschlag aus 3.000 €
    expect((await monat(id, 10))!.sv.pv.an).toBe(72_00);
  });

  it("rechnet nicht mit Schlüsseln, die andere Beiträge bedeuten, etwa für Auszubildende oder Rentner", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, personengruppe: "102", schluesselNotiz: "Ausbildung" });
    const { fehler } = await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-26" });
    expect(fehler).toEqual([expect.objectContaining({ meldung: expect.stringContaining("Mit Personengruppe 102") })]);
    await lohn.saveEmployee(actor, id, ANGESTELLTE);
    expect(await monat(id, 10)).toBeDefined();
  });

  it("rechnet Zuschlag und Abschläge der Pflegeversicherung aus den Geburtsdaten", async () => {
    const kind = (geburtsdatum: string) => ({ vorname: "Kim", geburtsdatum, nachweisAm: "2026-01-02" });
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE, { angaben: { kinder: [kind("2001-10-20"), kind("2015-01-01")] } });
    expect((await monat(id, 10))!.mitarbeiter.lohn.pflege).toEqual({ kinderlosenzuschlag: false, kinderUnter25: 2 });
    expect((await monat(id, 11))!.mitarbeiter.lohn.pflege).toEqual({ kinderlosenzuschlag: false, kinderUnter25: 1 });
  });

  it("beendet eine Beschäftigung, stellt dieselbe Person neu ein und löscht nur, was nie abgerechnet wurde", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE, { angaben: { geburtsname: "Kurz", kinder: [] } });
    const p = await monat(id, 10);
    await fest(p!.id);
    // Mitten im festgeschriebenen Monat geht auch über das Formular nicht
    for (const austritt of ["2026-09-30", "2026-10-30"]) {
      await expect(lohn.beendeBeschaeftigung(actor, { id, austritt })).rejects.toThrow(/Für Oktober 2026 .* festgeschrieben\. Storniere/);
      await expect(lohn.saveEmployee(actor, id, { ...ANGESTELLTE, austritt })).rejects.toThrow(/Für Oktober 2026 .* festgeschrieben\. Storniere/);
    }
    await lohn.beendeBeschaeftigung(actor, { id, austritt: "2026-10-31", grund: "Eigene Kündigung" });
    const neu = await lohn.wiedereinstellen(actor, { id, eintritt: "2027-02-01" });
    expect(await lohn.mitarbeiterSeite(neu)).toMatchObject({
      personalnummer: 2,
      eintritt: "2027-02-01",
      austritt: null,
      monatsgehalt: 3500_00,
      loeschbar: true,
      angaben: { geburtsname: "Kurz", austrittsgrund: "", vorherigeBeschaeftigungId: id },
    });
    expect(await lohn.mitarbeiterSeite(id)).toMatchObject({ austritt: "2026-10-31", loeschbar: false, letzteAbrechnung: "2026-10" });
    await expect(lohn.loescheMitarbeiter(actor, id)).rejects.toThrow(/bleibt erhalten/);
    await lohn.loescheMitarbeiter(actor, neu);
    expect((await lohn.listEmployees()).map((e) => e.id)).toEqual([id]);
    expect(await sql`select count(*)::int as n from openbuch_mitarbeiter_versionen`).toEqual([{ n: 1 }]);
  });

  it("nimmt eine eingetragene Änderung zurück, die Daten seit dem Eintritt nicht", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await lohn.saveEmployee(actor, id, { ...ANGESTELLTE, monatsgehalt: 4200_00 }, { gueltigAb: "2026-06" });
    const [erste, zweite] = (await lohn.mitarbeiterSeite(id))!.fassungen;
    await expect(lohn.loescheLohndaten(actor, { id, fassungId: erste!.id })).rejects.toThrow(/seit dem Eintritt/);
    await lohn.loescheLohndaten(actor, { id, fassungId: zweite!.id });
    expect((await lohn.getEmployee(id))!.monatsgehalt).toBe(3500_00);
    expect(await sql`select monatsgehalt from employees`).toEqual([{ monatsgehalt: 3500_00 }]);
  });

  it("rechnet niemanden ab, der laut Vermerk ruht oder extern abgerechnet wird", async () => {
    const ruhend = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const extern = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, vorname: "Max", steuerId: "" });
    await lohn.saveLohnVermerke(actor, ruhend, [{ von: "2026-10", bis: "2026-10", grund: "ruhend" }]);
    await lohn.saveLohnVermerke(actor, extern, [{ von: "2026-10", bis: null, grund: "extern" }]);
    expect(await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-26" })).toEqual({ angelegt: 0, fehler: [] });
    const { zeilen } = await lohn.monatsuebersicht(2026, 10);
    expect(zeilen.map((z) => [z.vermerk, z.vorschau])).toEqual([
      ["ruhend", null],
      ["extern", null],
    ]);
    // Im November nur noch extern
    expect(await lohn.abrechnen(actor, { year: 2026, month: 11, zahltag: "2026-11-26" })).toEqual({ angelegt: 1, fehler: [] });
  });

  it("schreibt ohne Versicherungsnummer fest und nennt sie als offen; die Schlüssel leitet es ab", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const p = await monat(id, 10);
    expect(p!.hinweise).toContainEqual(expect.stringContaining("Versicherungsnummer fehlt"));
    expect(p!.mitarbeiter).toMatchObject({ personengruppe: "101", beitragsgruppen: "1111" });
    await fest(p!.id);
    expect(await sql`select count(*)::int as n from journal_entries where source_type = 'lohn'`).toEqual([{ n: 1 }]);
  });

  it("bucht den Zuschuss zur privaten Krankenversicherung mit der Auszahlung und nennt ihn im Lohnkonto steuerfrei", async () => {
    const id = await lohn.saveEmployee(actor, null, {
      ...ANGESTELLTE,
      monatsgehalt: 7000_00,
      krankenversicherung: "privat",
      pkvBasisbeitrag: 520_00,
      pkvBeitragKv: 600_00,
      pkvBeitragPv: 80_00,
      freibetrag: 120_00,
    });
    const p = await monat(id, 10);
    expect(p!.mitarbeiter.beitragsgruppen).toBe("0110");
    expect(p!.auszahlung - p!.netto).toBe(340_00);
    await fest(p!.id);
    const [zeile] = await sql`select sum(credit)::int as haben from journal_lines where account = '3720'`;
    expect(zeile!.haben).toBe(p!.auszahlung);
    expect(await sql`select (sum(debit) - sum(credit))::int as rest from journal_lines`).toEqual([{ rest: 0 }]);
    const { konto } = (await lohn.lohnkontoDesJahres(id, 2026))!;
    expect(konto.zeilen[0]).toMatchObject({ steuerfrei: 340_00, merkmale: expect.stringMatching(/Frb 120,00/) });
  });

  it("lässt einen Minijob zweimal im Zeitjahr mit Grund über die Grenze, ein drittes Mal nicht", async () => {
    const id = await lohn.saveEmployee(actor, null, AUSHILFE);
    const ueber = async (m: number) => {
      const p = await monat(id, m);
      await expect(lohn.entwurfNeuBerechnen(actor, { id: p!.id, entgelt: 900_00 })).rejects.toThrow(/endet bei 603/);
      await lohn.entwurfNeuBerechnen(actor, { id: p!.id, entgelt: 900_00, grund: "Vertretung wegen Krankheit" });
      return p!.id as string;
    };
    await fest(await ueber(8));
    await fest(await ueber(10));
    expect(await sql`select sv->'ueberschreitung' as u from payslips order by month`).toEqual([
      { u: { grund: "Vertretung wegen Krankheit", bisher: 0 } },
      { u: { grund: "Vertretung wegen Krankheit", bisher: 1 } },
    ]);
    await expect(ueber(11)).rejects.toThrow(/schon zweimal/);
  });
});
