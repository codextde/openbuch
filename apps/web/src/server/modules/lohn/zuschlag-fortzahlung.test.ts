import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Zuschläge im Urlaub, bei Krankheit, an Feiertagen und im Beschäftigungsverbot mit Postgres (zuschlag-fortzahlung.ts): Vorschlag aus den
 * Abrechnungen davor, Übernahme, Steuer und Beiträge, Erstattung der Krankenkasse.
 */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1994-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  // Bei 40 Stunden 20,00 € je Stunde
  monatsgehalt: 3480_00,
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

describe.skipIf(!testDatabaseUrl)("Zuschläge ohne Arbeit (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-12-31";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_erstattungsantraege, openbuch_urlaub_buchungen, openbuch_abwesenheiten, openbuch_lohnangaben, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, iban)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh', 'DE02120300000000202051')`;
  });

  const zeile = async (month: number) =>
    (
      await sql`select p.* from payslips p where year = 2026 and month = ${month} and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`
    )[0]!;
  async function entwurf(month: number) {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return zeile(month);
  }
  async function fest(...monate: number[]) {
    for (const month of monate) await lohn.festschreiben(actor, { id: (await entwurf(month)).id, gegengeprueft: true }, heute);
  }
  const offen = async (monat: number) => (await lohn.zuschlaegeDesMonats(2026, monat))[0]?.offen ?? [];
  const nacht = (employeeId: string, von: string, intervall: "einmal" | "monatlich" = "monatlich") =>
    lohn.saveLohnangabe(actor, { employeeId, lohnart: "nachtzuschlag", von, menge: 40_00, intervall });
  const posten = (p: Awaited<ReturnType<typeof zeile>>, lohnart: string) => p.bestandteile.find((b: { lohnart?: string }) => b.lohnart === lohnart);

  it("schlägt im Urlaub den Durchschnitt der drei Monate davor vor und trägt ihn steuerpflichtig ein", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    await nacht(employeeId, "2026-05");
    // Mai ohne Abrechnung davor: 200 € in 144 Stunden, dazu der 1. Mai, Himmelfahrt und Pfingstmontag mit 24 Stunden
    expect(await offen(5)).toMatchObject([{ lohnart: "zuschlag_feiertag", betrag: 33_33, eingetragen: 0 }]);
    await fest(5, 6, 7);
    await lohn.saveAbwesenheit(actor, { employeeId, art: "urlaub", von: "2026-08-10", bis: "2026-08-14" });
    // 600 € in 144 + 176 + 184 Stunden, dafür 40 Stunden Urlaub: 47,62 €
    const [vorschlag, ...rest] = await offen(8);
    expect(rest).toEqual([]);
    expect(vorschlag).toMatchObject({ lohnart: "zuschlag_urlaub", betrag: 47_62 });
    expect(vorschlag!.rechnung[0]).toContain("Mai 2026 bis Juli 2026");
    const vorher = await entwurf(8);
    const punkte = await lohn.monatspruefung(2026, 8);
    expect(punkte.find((p) => p.text.includes("Zuschläge im Urlaub"))!.text).toContain("47,62");

    await lohn.zuschlaegeUebernehmen(actor, { employeeId, jahr: 2026, monat: 8 });
    expect(await offen(8)).toEqual([]);
    const mit = await entwurf(8);
    expect(posten(mit, "zuschlag_urlaub")).toMatchObject({ betrag: 47_62, laufend: true, steuerpflichtig: true, svPflichtig: true });
    // Der Nachtzuschlag bleibt frei, der fortgezahlte nicht
    expect(mit.steuer_brutto - vorher.steuer_brutto).toBe(47_62);
    expect(mit.sv_brutto - vorher.sv_brutto).toBe(47_62);

    await lohn.festschreiben(actor, { id: mit.id, gegengeprueft: true }, heute);
    expect(await offen(8)).toEqual([]);
    await expect(lohn.zuschlaegeUebernehmen(actor, { employeeId, jahr: 2026, monat: 8 })).resolves.toBeUndefined();
    expect(await lohn.korrekturen()).toMatchObject([]);
  });

  it("rechnet die fortgezahlten Zuschläge in die Erstattung der Krankenkasse, geteilt nach Abwesenheiten", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    await nacht(employeeId, "2026-06", "einmal");
    await fest(6);
    const { id: erste } = await lohn.saveAbwesenheit(actor, { employeeId, art: "krank", von: "2026-07-06", bis: "2026-07-10" });
    const { id: zweite } = await lohn.saveAbwesenheit(actor, { employeeId, art: "krank", von: "2026-07-20", bis: "2026-07-20" });
    // 200 € in 176 Stunden, 48 Stunden krank: 45,45 € und 9,09 €
    expect(await offen(7)).toMatchObject([{ lohnart: "zuschlag_krank", betrag: 54_54 }]);
    await lohn.zuschlaegeUebernehmen(actor, { employeeId, jahr: 2026, monat: 7 });
    await fest(7);
    // 3.480 € × 5 / 31 = 561,29 € und × 1 / 31 = 112,26 €, dazu der Anteil an den Zuschlägen
    expect((await lohn.erstattungSeite(erste!, "2026-07", heute))!.fortgezahlt).toBe(561_29 + 45_45);
    expect((await lohn.erstattungSeite(zweite!, "2026-07", heute))!.fortgezahlt).toBe(112_26 + 9_09);
  });

  it("nimmt im Beschäftigungsverbot die Monate vor der Schwangerschaft und rechnet nichts ohne Termin", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    for (const von of ["2026-01", "2026-02", "2026-03"]) await nacht(employeeId, von, "einmal");
    await fest(1, 2, 3, 4, 5);
    const verbot = { employeeId, art: "beschaeftigungsverbot", von: "2026-06-01", bis: "2026-06-30" } as const;
    const { id } = await lohn.saveAbwesenheit(actor, verbot);
    expect(await offen(6)).toMatchObject([{ lohnart: "zuschlag_verbot", betrag: null }]);
    expect((await offen(6))[0]!.rechnung[0]).toContain("Geburtstermin");
    // Ohne Betrag trägt die Übernahme nichts ein
    await lohn.zuschlaegeUebernehmen(actor, { employeeId, jahr: 2026, monat: 6 });
    expect(await sql`select 1 from openbuch_lohnangaben where lohnart like 'zuschlag_%'`).toHaveLength(0);

    // 280 Tage vor dem 15.1.2027 ist der 10.4.2026: Januar bis März mit 168 + 160 + 176 Stunden
    await lohn.saveAbwesenheit(actor, { ...verbot, id: id!, angaben: { termin: "2027-01-15" } });
    expect(await offen(6)).toMatchObject([{ lohnart: "zuschlag_verbot", betrag: Math.round((600_00 * 176) / 504) }]);
    await lohn.saveAbwesenheit(actor, { ...verbot, id: id!, angaben: { termin: "2027-01-15", teilweise: true } });
    expect((await offen(6))[0]!.rechnung[0]).toContain("nur für einen Teil");
  });

  it("zählt beim Stundenlohn die eingetragenen Stunden und schweigt, wo es keine Zuschläge gab", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, stundenlohn: 20_00 });
    const stunden = (von: string, menge: number) => lohn.saveLohnangabe(actor, { employeeId, lohnart: "stunden", von, menge });
    await stunden("2026-06", 160_00);
    await fest(6);
    await lohn.saveAbwesenheit(actor, { employeeId, art: "urlaub", von: "2026-07-06", bis: "2026-07-10" });
    await stunden("2026-07", 144_00);
    expect(await offen(7)).toEqual([]);
    // Zuschläge erst seit Juli: der Juni zählt trotzdem, also bleibt es bei 0 €
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "sonntagszuschlag", von: "2026-07", menge: 16_00 });
    expect(await offen(7)).toEqual([]);
    await fest(7);
    await lohn.saveAbwesenheit(actor, { employeeId, art: "krank", von: "2026-08-03", bis: "2026-08-04" });
    // 160 € in 160 + 144 Stunden, 16 Stunden krank
    expect(await offen(8)).toMatchObject([{ lohnart: "zuschlag_krank", betrag: Math.round((160_00 * 16) / 304) }]);
  });

  it("hebt mit einer festen Zulage die Grenze des freien Teils (R 3b Abs. 2 LStR)", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    // Vereinbart sind 5,25 € je Stunde, frei sind 25 % von 20 €
    const angabe = { employeeId, lohnart: "nachtzuschlag", von: "2026-06", menge: 40_00, satz: 5_25 } as const;
    await lohn.saveLohnangabe(actor, angabe);
    const ohne = await entwurf(6);
    expect(ohne.steuer_brutto).toBe(3480_00 + 10_00);
    // 174 € Zulage sind 1 € je Stunde mehr
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "zulage", von: "2026-06", betrag: 174_00, intervall: "monatlich" });
    expect((await entwurf(6)).steuer_brutto).toBe(3480_00 + 174_00);
  });
});
