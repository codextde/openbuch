import { formatDecimal } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { dkbCsv } from "../bank/test-kontoauszug.ts";
import type { EmployeeInput } from "./employees.ts";

/* Kurzarbeit von der Anzeige bis zum Antrag mit Postgres (docs/lohn-kurzarbeit.md) */

const TOM: EmployeeInput = {
  vorname: "Tom",
  nachname: "Werk",
  strasse: "Gasse 1",
  plz: "50667",
  ort: "Köln",
  geburtsdatum: "1985-04-12",
  steuerId: "47291830467",
  steuerklasse: 3,
  kinderfreibetraege: 1000,
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 3200_00,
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
  eintritt: "2024-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
};

describe.skipIf(!testDatabaseUrl)("Kurzarbeit (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const HEUTE = "2026-12-31";
  const zeitraum = {
    grundlage: "einzeln" as const,
    von: "2026-10",
    angezeigtAm: "2026-10-05",
    bescheidAm: "2026-10-20",
    kugNummer: "K12345678",
    ausfallNummer: "AA-1",
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    bank = await import("../bank/index.ts");
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate allocations, bank_transactions, bank_imports, bank_accounts, openbuch_kurzarbeit_antraege, openbuch_kurzarbeit_monate, openbuch_kurzarbeit, openbuch_abwesenheiten, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '50667', 'Köln', 'rechnung@example.com', '215/5123/4567', 'NW', 'SKR03', 'soll', 'gmbh')`;
  });

  const einrichten = async () => ({ employeeId: await lohn.saveEmployee(actor, null, TOM), kurzarbeitId: await lohn.saveKurzarbeit(actor, zeitraum) });
  // Oktober 2026: 22 Arbeitstage, der 3. ist ein Samstag
  const halb = { monat: "2026-10", sollStunden: 176_00, ausfall: 88_00 };

  async function abrechnen(month: number, fest = true) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${month}-28` });
    const [p] = await sql<{ id: string }[]>`select id from payslips where month = ${month} and locked_at is null`;
    if (fest) await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, HEUTE);
    return p!.id;
  }
  async function umsatz(betrag: number) {
    await bank.importStatement(actor, { bytes: dkbCsv([["15.12.26", "Erstattung", "Oktober 2026", formatDecimal(betrag)]]), filename: "auszug.csv" }, null);
    return (await sql`select id from bank_transactions where amount = ${betrag}`)[0]!.id as string;
  }
  const slip = async (id: string) => (await sql`select * from payslips where id = ${id}`)[0]!;

  it("rechnet den Entwurf neu, bucht die Forderung und stellt den Antrag zusammen", async () => {
    const ids = await einrichten();
    const id = await abrechnen(10, false);
    expect((await slip(id)).brutto).toBe(3200_00);
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    const p = await slip(id);
    expect(p).toMatchObject({ brutto: 1600_00, sv: { kurzarbeit: { soll: 3200_00, ist: 1600_00, leistungssatz: 1, ausfall: 88_00 } } });
    // Andere Stunden: Das gekürzte Gehalt gilt nicht als von Hand eingetragen
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, ausfall: 44_00 });
    expect((await slip(id)).brutto).toBe(2400_00);
    await lohn.loescheKurzarbeitMonat(actor, { employeeId: ids.employeeId, monat: "2026-10" });
    expect((await slip(id)).brutto).toBe(3200_00);
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    await lohn.festschreiben(actor, { id, gegengeprueft: true }, HEUTE);
    const { kug } = p.sv.kurzarbeit;
    const [forderung] = await sql`select sum(debit - credit)::int as saldo from journal_lines where account = '1544'`;
    expect(forderung!.saldo).toBe(kug);

    const seite = await lohn.kurzarbeitSeite("2026-10", HEUTE);
    expect(seite.monate[0]).toMatchObject({
      summe: kug,
      festgeschrieben: 1,
      antrag: null,
      frist: "2027-02-01",
      dauer: { nummer: 1 },
      erfordernis: { erfuellt: true },
    });
    const wahl = { id: ids.kurzarbeitId, monat: "2026-10", liste: "agentur" };
    const datei = await lohn.kurzarbeitDatei({ ...wahl, format: "csv" }, HEUTE);
    expect(datei.format === "csv" && datei.csv).toMatch(/K12345678[\s\S]*Werk, Tom, 12120485M123;88,00;3200,00;1600,00/);
    await lohn.vermerkeKurzarbeitAntrag(actor, { id: ids.kurzarbeitId, monat: "2026-10", gestelltAm: "2026-11-10" }, HEUTE);
    expect((await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate[0]!.antrag).toMatchObject({ betrag: kug, geaendert: false });

    // Festgeschrieben bleibt festgeschrieben; nach dem Storno kennzeichnet die Liste die Korrektur
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, ausfall: 80_00 })).rejects.toThrow(/ist festgeschrieben\. Storniere/);
    await expect(lohn.loescheKurzarbeitMonat(actor, { employeeId: ids.employeeId, monat: "2026-10" })).rejects.toThrow(/ist festgeschrieben/);
    await lohn.stornieren(actor, { id, grund: "Stunden falsch" }, HEUTE);
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, ausfall: 80_00 });
    await abrechnen(10);
    expect((await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate[0]!.antrag).toMatchObject({ geaendert: true });
    const korrektur = await lohn.kurzarbeitDatei({ ...wahl, format: "csv" }, HEUTE);
    expect(korrektur.format === "csv" && korrektur.csv).toMatch(/Korrektur der Abrechnungsliste[\s\S]*1 K/);
  });

  it("nimmt nichts an, wofür es kein Kurzarbeitergeld gibt", async () => {
    const ids = await einrichten();
    // Vor der Anzeige, außerhalb des Zeitraums, zu viele Stunden, Feiertag und Urlaub
    await expect(lohn.saveKurzarbeit(actor, { ...zeitraum, von: "2026-09" })).rejects.toThrow(/frühestens ab dem Monat/);
    await expect(lohn.saveKurzarbeit(actor, { ...zeitraum, von: "2026-12", angezeigtAm: "2026-12-01", bescheidAm: null })).rejects.toThrow(
      /schon Kurzarbeit eingetragen/,
    );
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, monat: "2026-09" })).rejects.toThrow(/keine Kurzarbeit eingetragen/);
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, ausfall: 180_00 })).rejects.toThrow(/nicht mehr Stunden/);
    // Dezember 2026: 25. an einem Freitag, dazu eine Woche Urlaub
    await sql`insert into openbuch_abwesenheiten (employee_id, art, von, bis) values (${ids.employeeId}, 'urlaub', '2026-12-14', '2026-12-18')`;
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, monat: "2026-12", sollStunden: 184_00, ausfall: 137_00 })).rejects.toThrow(
      /48,00 Feiertag, Urlaub .* höchstens 136,00/,
    );
    // Krankengeld nur, wer schon vor Oktober krank war
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, krank: 8_00 })).rejects.toThrow(/schon vor dem 01\.10\.2026 krank/);
    const mini = await lohn.saveEmployee(actor, null, {
      ...TOM,
      vorname: "Mia",
      art: "minijob",
      monatsgehalt: 500_00,
      personengruppe: "109",
      beitragsgruppen: "6100",
      steuerId: "",
    });
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, employeeId: mini })).rejects.toThrow(/nicht im Minijob/);
    expect(await sql`select 1 from openbuch_kurzarbeit_monate`).toHaveLength(0);
    // Der Zeitraum bleibt, solange Monate daran hängen
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    await expect(lohn.loescheKurzarbeit(actor, ids.kurzarbeitId)).rejects.toThrow(/Ausfallstunden oder Anträge/);
    await expect(lohn.saveKurzarbeit(actor, { ...zeitraum, id: ids.kurzarbeitId, von: "2026-11" })).rejects.toThrow(/schon Ausfallstunden/);
  });

  it("trennt Krankengeld für die Krankenkasse und hält die Bezugsdauer ein", async () => {
    const ids = await einrichten();
    await sql`insert into openbuch_abwesenheiten (employee_id, art, von, bis) values (${ids.employeeId}, 'krank', '2026-09-28', '2026-10-09')`;
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, ausfall: 60_00, krank: 28_00 });
    const p = await slip(await abrechnen(10));
    const { kurzarbeit: k, fiktiv } = p.sv;
    expect(k.krankengeld).toBe(Math.round((k.jeStunde * 28_00) / 100));
    expect(fiktiv.rv).toBe(Math.round(((3200_00 - 1600_00) * 0.8 * 60) / 88));
    const [seite] = (await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate;
    expect(seite!.kassen).toEqual([{ name: "Techniker Krankenkasse", betriebsnummer: "15027365", betrag: k.krankengeld }]);
    const liste = await lohn.kurzarbeitDatei({ id: ids.kurzarbeitId, monat: "2026-10", liste: "kasse-15027365", format: "pdf" }, HEUTE);
    expect(liste.format === "pdf" && liste.pdf.length).toBeGreaterThan(1000);

    // Beide Erstattungen lassen sich dem Bankumsatz zuordnen, danach ist nichts mehr offen
    await expect(bank.allocate(actor, { kind: "kugErstattung", transactionId: await umsatz(k.kug + 1), amount: k.kug + 1 })).rejects.toThrow();
    await bank.allocate(actor, { kind: "kugErstattung", transactionId: await umsatz(k.kug), amount: k.kug });
    await bank.allocate(actor, { kind: "aagErstattung", transactionId: await umsatz(k.krankengeld), amount: k.krankengeld });
    const offen = await sql`select account from journal_lines where account in ('1544', '1520') group by account having sum(debit) <> sum(credit)`;
    expect(offen).toEqual([]);

    // Zwölf Monate davor: Ab Januar 2027 ist die Dauer verbraucht
    await sql`update openbuch_kurzarbeit set von = '2026-01-01', angezeigt_am = '2026-01-02'`;
    for (const m of ["01", "02", "03", "04", "05", "06", "07", "08", "09", "11", "12"]) {
      await sql`insert into openbuch_kurzarbeit_monate (kurzarbeit_id, employee_id, monat, soll_stunden, ausfall) values (${ids.kurzarbeitId}, ${ids.employeeId}, ${`2026-${m}-01`}, 16000, 8000)`;
    }
    await expect(lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb, monat: "2027-01" })).rejects.toThrow(
      /längstens 12 Monate .* der Januar 2027 wäre der 13\. seit Januar 2026/,
    );
  });

  it("sperrt den Monat ohne Anzeige und meldet Personen ohne Ausfall", async () => {
    const ids = await einrichten();
    await lohn.saveKurzarbeit(actor, { ...zeitraum, id: ids.kurzarbeitId, angezeigtAm: null, bescheidAm: null });
    await lohn.saveEmployee(actor, null, { ...TOM, vorname: "Ina", steuerId: "" });
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    const punkte = (await lohn.monatspruefung(2026, 10)).filter((p) => p.link === "/lohn/kurzarbeit");
    expect(punkte.map((p) => [p.schwere, p.wer])).toEqual([
      ["sperrt", "Tom Werk"],
      ["auffaellig", "Ina Werk"],
    ]);
    // Weder der Mindestlohn noch der Sprung zum Vormonat zählt in der Kurzarbeit
    expect((await lohn.monatspruefung(2026, 10)).some((p) => /Mindestlohn|Brutto .* statt/.test(p.text))).toBe(false);
  });
});
