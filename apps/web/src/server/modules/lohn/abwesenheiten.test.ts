import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Abwesenheiten mit Postgres (abwesenheiten.ts, urlaub.ts, ausfall.ts): Folgen für Entwurf, Sozialversicherungstage und Anlässe,
 * Urlaubskonto mit Auszahlung, bezahlte Stunden ohne Arbeit beim Stundenlohn.
 */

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
  monatsgehalt: 3500_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2025-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  urlaubstage: 300,
};

describe.skipIf(!testDatabaseUrl)("Abwesenheiten (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sv: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-06-30";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    sv = await import("../sv-meldungen/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_urlaub_buchungen, openbuch_sv_anlaesse, openbuch_abwesenheiten, openbuch_lohnangaben, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
  });

  async function monat(month: number) {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return zeile(month);
  }
  const zeile = async (month: number) => (await sql`select * from payslips where month = ${month}`)[0]!;
  const anlaesse = async () => (await sql`select art, von::text, bis::text from openbuch_sv_anlaesse order by von`).map((a) => ({ ...a }));

  it("zahlt sechs Wochen weiter und kürzt danach Lohn und Sozialversicherungstage", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const entwurf = await monat(2);
    expect(entwurf.brutto).toBe(3500_00);
    // 42 Tage ab dem 12. Januar enden am 22. Februar
    const krank = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-01-12" });
    expect(krank.zuKorrigieren).toEqual([]);
    expect(await anlaesse()).toEqual([{ art: "leistung", von: "2026-02-23", bis: null }]);
    expect(await zeile(2)).toMatchObject({ brutto: 2750_00, sv_tage: 22 });

    await lohn.saveAbwesenheit(actor, { id: krank.id, employeeId: id, art: "krank", von: "2026-01-12", bis: "2026-02-24" });
    expect(await anlaesse()).toEqual([{ art: "leistung", von: "2026-02-23", bis: "2026-02-24" }]);
    expect(await zeile(2)).toMatchObject({ sv_tage: 26 });
    // Dieselbe Krankheit kommt wieder: Der Anspruch ist verbraucht
    const wieder = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-03-16", bis: "2026-03-20", folgtAuf: krank.id });
    expect((await anlaesse()).at(-1)).toEqual({ art: "leistung", von: "2026-03-16", bis: "2026-03-20" });
    await lohn.loescheAbwesenheit(actor, { id: wieder.id!, employeeId: id });
    await lohn.loescheAbwesenheit(actor, { id: krank.id!, employeeId: id });
    expect(await anlaesse()).toEqual([]);
    expect(await zeile(2)).toMatchObject({ brutto: 3500_00, sv_tage: 30 });
  });

  it("nennt festgeschriebene Monate, die eine Korrektur brauchen", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const mai = await monat(5);
    await lohn.festschreiben(actor, { id: mai.id, gegengeprueft: true }, heute);
    const r = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "unbezahlt", von: "2026-05-18", bis: "2026-05-22" });
    expect(r.zuKorrigieren).toEqual(["Mai 2026"]);
    expect(await zeile(5)).toMatchObject({ brutto: 3500_00 });
  });

  it("lehnt Doppeltes ab und hält abgeleitete Anlässe im SV-Meldeportal fest", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const eltern = { employeeId: id, art: "elternzeit", von: "2026-04-01", bis: "2026-05-31" } as const;
    await lohn.saveAbwesenheit(actor, eltern);
    await expect(lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-05-04", bis: "2026-05-08" })).rejects.toThrow("schon „Elternzeit“");
    const [anlass] = await sql`select id from openbuch_sv_anlaesse`;
    await expect(sv.loescheAnlass(actor, anlass!.id)).rejects.toThrow("aus den Abwesenheiten");
    await expect(sv.saveAnlass(actor, { ...eltern, id: anlass!.id })).rejects.toThrow("aus den Abwesenheiten");
    await sv.saveAnlass(actor, { employeeId: id, art: "unbezahlt", von: "2026-07-01", bis: "2026-07-10" });
    await expect(lohn.saveAbwesenheit(actor, { employeeId: id, art: "unbezahlt", von: "2026-07-06", bis: "2026-07-17" })).rejects.toThrow("Lösch ihn dort");
    // Krank im Urlaub geht
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-08-03", bis: "2026-08-14" });
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-08-10", bis: "2026-08-11", bescheinigungAb: "2026-08-10" });
    const stand = await lohn.abwesenheitenDerPerson(id, "2026-12-31");
    expect(stand!.konto[0]).toMatchObject({ jahr: 2026, anspruch: 300, genommen: 80, rest: 220 });
    // 60 volle Tage Elternzeit: zwei Zwölftel darf die Firma kürzen
    expect(stand!.kuerzungen).toEqual([{ jahr: 2026, grund: "elternzeit", monate: 2, tage: 50 }]);
  });

  it("führt das Urlaubskonto bis zur Auszahlung beim Austritt", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, austritt: "2026-09-30" });
    await lohn.saveUrlaubBuchung(actor, { employeeId: id, jahr: 2026, art: "anfangsbestand", tage: 40, datum: "2026-01-02" });
    await lohn.saveUrlaubBuchung(actor, { employeeId: id, jahr: 2026, art: "anfangsbestand", tage: 30, datum: "2026-01-02" });
    await expect(lohn.saveUrlaubBuchung(actor, { employeeId: id, jahr: 2025, art: "hinweis", datum: "2026-01-02" })).rejects.toThrow("in dem du ihn gibst");
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-07-06", bis: "2026-07-10", halbLetzter: true });
    const vorher = await lohn.abwesenheitenDerPerson(id, heute);
    // 9/12 von 30 sind 22,5, aufgerundet 23; drei aus dem Vorjahr, 4,5 genommen
    expect(vorher!.konto[0]).toMatchObject({ anspruch: 230, uebertrag: 30, geplant: 45, rest: 260 });
    // 3 × 3.500 € durch 13 Wochen zu fünf Tagen
    expect(vorher!.abgeltung).toEqual({ tage: 215, jeTag: 161_54, monat: "2026-09" });
    await expect(lohn.urlaubAbgelten(actor, { employeeId: id, tage: 220, betrag: 100_00, monat: "2026-09" }, heute)).rejects.toThrow(
      "Übrig sind nur 21,5 Tage",
    );
    await lohn.urlaubAbgelten(actor, { employeeId: id, tage: 215, betrag: 3473_11, monat: "2026-09" }, heute);
    const [bezug] = await sql`select id, lohnart, betrag::int, bezeichnung from openbuch_lohnangaben`;
    expect(bezug).toMatchObject({ lohnart: "urlaubsabgeltung", betrag: 3473_11, bezeichnung: "Urlaubsabgeltung 21,5 Tage" });
    expect((await lohn.abwesenheitenDerPerson(id, "2026-10-01"))!.abgeltung).toBeNull();
    const [auszahlung] = (await lohn.abwesenheitenDerPerson(id, heute))!.buchungen.filter((b) => b.art === "auszahlung");
    await expect(lohn.loescheUrlaubBuchung(actor, { id: auszahlung!.id, employeeId: id })).rejects.toThrow("Lösch sie dort");
    await lohn.loescheLohnangabe(actor, { id: bezug!.id, employeeId: id });
    expect((await lohn.abwesenheitenDerPerson(id, heute))!.abgeltung).toMatchObject({ tage: 215 });
  });

  it("schlägt die Auszahlung des Resturlaubs auch nach Neujahr vor", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, austritt: "2026-12-31" });
    const vorher = (await lohn.abwesenheitenDerPerson(id, "2026-12-30"))!.abgeltung;
    expect(vorher).toMatchObject({ tage: 300, monat: "2026-12" });
    expect((await lohn.abwesenheitenDerPerson(id, "2027-01-04"))!.abgeltung).toEqual(vorher);
    await lohn.urlaubAbgelten(actor, { employeeId: id, tage: 300, betrag: 100_00, monat: "2026-12" }, "2027-01-04");
    expect((await lohn.abwesenheitenDerPerson(id, "2027-01-04"))!.abgeltung).toBeNull();
  });

  it("beendet Zeiten ohne Lohn mit der Beschäftigung und rechnet sie nach einem anderen Austritt neu", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-01-12" });
    expect(await anlaesse()).toEqual([{ art: "leistung", von: "2026-02-23", bis: null }]);
    const februar = await monat(2);
    expect(februar.brutto).toBe(2750_00);
    await lohn.beendeBeschaeftigung(actor, { id, austritt: "2026-03-31" });
    expect(await anlaesse()).toEqual([{ art: "leistung", von: "2026-02-23", bis: "2026-03-31" }]);
    // Der Entwurf bleibt gekürzt und hält das nicht für ein eingetragenes Entgelt
    const zeilen = async () => (await lohn.monatsuebersicht(2026, 2)).zeilen[0]!.payslips[0];
    expect(await zeilen()).toMatchObject({ brutto: 2750_00, eigenesEntgelt: null });
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "unbezahlt", von: "2026-01-05", bis: "2026-01-07" });
    await lohn.saveEmployee(actor, id, { ...PERSON, austritt: "2026-02-20" });
    expect(await anlaesse()).toEqual([{ art: "unbezahlt", von: "2026-01-05", bis: "2026-01-07" }]);
    await lohn.saveEmployee(actor, id, PERSON);
    expect((await anlaesse()).at(-1)).toEqual({ art: "leistung", von: "2026-02-23", bis: null });
  });

  it("trägt beim Stundenlohn Feiertage, Urlaub und Krankheit als Stunden ein", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, stundenlohn: 20_00, monatsgehalt: 1, arbeitszeit: [800, 800, 800, 800, 600, 0, 0] });
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-04-07", bis: "2026-04-10" });
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-04-20", bis: "2026-04-21" });
    // Karfreitag 6 und Ostermontag 8 Stunden; Dienstag bis Freitag Urlaub 30; zwei Tage krank 16
    const offen = (await lohn.ausfallDesMonats(2026, 4))[0]!;
    expect(offen).toEqual({
      employeeId: id,
      offen: [
        { lohnart: "feiertagslohn", stunden: 1400, eingetragen: 0 },
        { lohnart: "urlaubslohn", stunden: 3000, eingetragen: 0 },
        { lohnart: "krankenlohn", stunden: 1600, eingetragen: 0 },
      ],
    });
    expect((await lohn.monatspruefung(2026, 4)).map((p) => p.text).join(" ")).toContain("Lohn für Feiertage 14,00 Std.");
    await lohn.ausfallUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 4 });
    expect(await lohn.ausfallDesMonats(2026, 4)).toEqual([]);
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "stunden", von: "2026-04", menge: 100_00 });
    const april = await monat(4);
    expect(april.brutto).toBe(160 * 20_00);
    // Weniger krank: Die Zahl wird ersetzt, nicht addiert
    const [krank] = await sql`select id from openbuch_abwesenheiten where art = 'krank'`;
    await lohn.loescheAbwesenheit(actor, { id: krank!.id, employeeId: id });
    await lohn.ausfallUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 4 });
    expect((await zeile(4)).brutto).toBe(144 * 20_00);
    // Zahlt ein wiederkehrender Bezug die Stunden schon, kommen sie nicht noch einmal dazu
    await sql`delete from openbuch_lohnangaben where lohnart = 'feiertagslohn'`;
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "feiertagslohn", von: "2026-04", intervall: "monatlich", menge: 10_00 });
    await lohn.ausfallUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 4 });
    expect((await zeile(4)).brutto).toBe(144 * 20_00);
  });

  it("druckt den Stand des Urlaubskontos auf die Abrechnung und zeigt den Monat des Teams", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-05-04", bis: "2026-05-05" });
    const mai = await monat(5);
    const { abrechnungDokument } = await import("./abrechnung-pdf.ts");
    const { getPayslip } = await import("./payroll.ts");
    const p = (await getPayslip(mai.id))!;
    expect((await abrechnungDokument(p, { entwurf: true, heute })).urlaub).toBe("Anspruch 30, genommen 2, Rest 28 Tage");
    const team = await lohn.teamKalender(2026, 5, heute);
    expect(team.personen).toEqual([expect.objectContaining({ id, frei: 280 })]);
    expect(team.feiertage.map((f) => f.name)).toEqual(["Tag der Arbeit", "Christi Himmelfahrt", "Pfingstmontag"]);
    expect(team.ohneHinweis).toEqual([{ id, name: "Lena Beispiel", tage: "28" }]);
    await lohn.saveUrlaubBuchung(actor, { employeeId: id, jahr: 2026, art: "hinweis", datum: heute });
    expect((await lohn.teamKalender(2026, 5, heute)).ohneHinweis).toEqual([]);
  });
});
