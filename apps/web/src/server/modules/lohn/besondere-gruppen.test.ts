import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Ausbildung, Studium, Rente, Versorgungswerk und Geschäftsführung von den Stammdaten bis zu Buchung, Bescheinigung und Überweisung */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "2002-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-10-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const WERK = { name: "Ärzteversorgung Muster", mitgliedsnummer: "M 4711", firmenzahler: true, iban: "DE02120300000000202051" };
const VOLLRENTE = { art: "altersvollrente" as const, verzichtAb: null };
const HEUTE = "2026-12-29";

describe.skipIf(!testDatabaseUrl)("Besondere Gruppen im Lohn (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sv: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    sv = await import("../sv-meldungen/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const abrechnen = (month: number) => lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
  const abrechnung = async (employeeId: string, month: number) => {
    const [p] = await sql`select * from payslips p where employee_id = ${employeeId} and month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  const festschreiben = async (employeeId: string, month: number) => {
    await abrechnen(month);
    const { id } = await abrechnung(employeeId, month);
    await lohn.festschreiben(actor, { id, gegengeprueft: true }, HEUTE);
    return abrechnung(employeeId, month);
  };
  const zeile = async (month: number) => (await lohn.monatsuebersicht(2026, month)).zeilen[0]!;
  const konten = async () => {
    const saldo = await sql<{ account: string; saldo: number }[]>`select account, sum(debit - credit)::int as saldo from journal_lines group by account`;
    return Object.fromEntries(saldo.map((z) => [z.account, z.saldo]));
  };

  it("rechnet Auszubildende ohne Midijob und bis 325 € ohne Abzug, auch wenn Weihnachtsgeld darüber führt", async () => {
    const azubi = { ...PERSON, gruppe: "azubi" as const, monatsgehalt: 1200_00 };
    const id = await lohn.saveEmployee(actor, null, azubi);
    const oktober = await festschreiben(id, 10);
    // 1.200 € × (7,3 + 1,45 + 1,8 + 9,3 + 1,3) %
    expect(oktober).toMatchObject({ sv_arbeitnehmer: 253_80, mitarbeiter: { personengruppe: "102", beitragsgruppen: "1111" } });
    await lohn.saveEmployee(actor, id, { ...azubi, monatsgehalt: 300_00 }, { gueltigAb: "2026-11" });
    await abrechnen(11);
    expect(await abrechnung(id, 11)).toMatchObject({ sv_arbeitnehmer: 0, netto: 300_00, mitarbeiter: { personengruppe: "121" } });
    // Der festgeschriebene Monat bleibt, wie er ist
    expect((await zeile(10)).payslips[0]).toMatchObject({ ueberholt: false });
  });

  it("lässt unmögliche Angaben nicht zu", async () => {
    const speichern = (teil: Partial<EmployeeInput>) => lohn.saveEmployee(actor, null, { ...PERSON, ...teil });
    await expect(speichern({ gruppe: "azubi", art: "minijob" })).rejects.toThrow("sozialversicherungspflichtig");
    await expect(speichern({ gruppe: "kurzfristig" })).rejects.toThrow();
    await expect(speichern({ gruppe: "werkstudent", rente: VOLLRENTE })).rejects.toThrow("rechnet OpenBuch nicht");
    await expect(speichern({ versorgungswerk: { ...WERK, iban: "" } })).rejects.toThrow("IBAN des Versorgungswerks");
    await expect(speichern({ rente: { art: "keine", verzichtAb: "2026-10-01" } })).rejects.toThrow("Verzicht");
    await sql`update company set rechtsform = 'einzelunternehmen'`;
    await expect(speichern({ gruppe: "geschaeftsfuehrung" })).rejects.toThrow("nur in GmbH und UG");
    await sql`update company set rechtsform = 'gmbh'`;
    const id = await speichern({ gruppe: "geschaeftsfuehrung" });
    await sql`update company set rechtsform = 'einzelunternehmen'`;
    await expect(lohn.saveEmployee(actor, id, { ...PERSON, gruppe: "geschaeftsfuehrung", austritt: "2026-12-31" })).resolves.toBe(id);
  });

  it("fragt nach der Regelaltersgrenze nach der Rente und stellt dann die Aktivrente frei", async () => {
    // Regelaltersgrenze am 14.4.2024
    const karl = { ...PERSON, geburtsdatum: "1958-04-15", monatsgehalt: 2500_00 };
    const id = await lohn.saveEmployee(actor, null, karl);
    expect((await abrechnen(10)).fehler).toMatchObject([{ meldung: expect.stringContaining("unter „Rente“") }]);
    await lohn.saveEmployee(actor, id, { ...karl, rente: VOLLRENTE });
    const oktober = await festschreiben(id, 10);
    expect(oktober).toMatchObject({ steuer_brutto: 500_00, sv_brutto: 2500_00, mitarbeiter: { personengruppe: "119", beitragsgruppen: "3321" } });
    // Ermäßigter Beitrag 7,0 %, Zusatzbeitrag 1,45 %, Pflege 1,8 %; Renten- und Arbeitslosenversicherung zahlt nur der Betrieb
    expect(oktober.sv_arbeitnehmer).toBe(256_25);
    expect(oktober.sv).toMatchObject({ rv: { an: 0, ag: 232_50 }, av: { an: 0, ag: 32_50 } });
    const lsta = await lohn.lstaOverview({ year: 2026, zeitraum: 10 }, HEUTE);
    expect(lsta.kennzahlen).toMatchObject({ kz42: { lfdJahr: oktober.lohnsteuer } });

    const konto = (await lohn.lohnkontoDesJahres(id, 2026))!.konto;
    expect(konto.summe).toMatchObject({ steuerBrutto: 500_00, steuerfrei: 2000_00 });

    await lohn.saveEmployee(actor, id, { ...karl, rente: VOLLRENTE, austritt: "2026-10-31" });
    const [stand] = (await lohn.lstbUebersicht(2026, HEUTE)).mitarbeiter;
    // Auf die 500 € steuerpflichtigen Lohn entfällt ein Fünftel der Beiträge
    expect(stand!.ergebnis).toMatchObject({
      status: "bereit",
      werte: { bruttoarbeitslohn: 500_00, aktivrente: 2000_00, rvArbeitgeber: 0, kvArbeitnehmer: 42_25, pvArbeitnehmer: 9_00 },
    });
  });

  it("überweist den ganzen Beitrag an das Versorgungswerk, nach einem Wechsel für alte Monate weiter an das frühere", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, versorgungswerk: WERK });
    const oktober = await festschreiben(id, 10);
    expect(oktober.mitarbeiter).toMatchObject({ beitragsgruppen: "1011", lohn: { versorgungswerk: { name: WERK.name, firmenzahler: true } } });
    // Zuschuss 279 € vom Betrieb, 279 € aus dem Netto (9,3 % von 3.000 €)
    expect(oktober.netto - oktober.auszahlung).toBe(279_00);
    const saldo = await konten();
    expect(Object.values(saldo).reduce((s, n) => s + n, 0)).toBe(0);
    expect(saldo["3725"]).toBe(-558_00);
    expect(saldo["3720"]).toBe(-oktober.auszahlung);

    const neu = { ...WERK, name: "Ärzteversorgung Neustadt", iban: "DE75512108001245126199" };
    await lohn.saveEmployee(actor, id, { ...PERSON, versorgungswerk: neu }, { gueltigAb: "2026-11" });
    await festschreiben(id, 11);
    const dritte = async (month: number) => (await sv.lohnAbgaben(2026, month, HEUTE)).filter((a) => a.art === "dritte");
    expect(await dritte(10)).toMatchObject([
      {
        gegenstand: `dritte:${id}:2026-10`,
        empfaenger: WERK.name,
        betrag: 558_00,
        iban: WERK.iban,
        verwendungszweck: "M 4711 Lena Beispiel 10/2026",
        problem: null,
      },
    ]);
    expect(await dritte(11)).toMatchObject([{ empfaenger: neu.name, betrag: 558_00, iban: neu.iban }]);

    await lohn.saveEmployee(actor, id, { ...PERSON, versorgungswerk: neu, austritt: "2026-11-30" });
    const [stand] = (await lohn.lstbUebersicht(2026, HEUTE)).mitarbeiter;
    expect(stand!.ergebnis).toMatchObject({ werte: { rvArbeitgeber: 0, rvArbeitnehmer: 0, werkArbeitgeber: 558_00, werkArbeitnehmer: 558_00 } });
  });

  it("bucht das Gehalt einer Geschäftsführung ohne Beteiligung auf ein eigenes Konto, ohne Umlage U1", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, gruppe: "geschaeftsfuehrung" });
    const p = await festschreiben(id, 10);
    expect(p.sv).toMatchObject({ umlagen: { u1: 0, u2: 13_20 } });
    expect(await konten()).toMatchObject({ "6027": 3000_00 });
  });

  it("zählt für das U1-Verfahren weder Auszubildende noch die Geschäftsführung", async () => {
    for (const gruppe of ["", "azubi", "geschaeftsfuehrung"] as const) await lohn.saveEmployee(actor, null, { ...PERSON, gruppe });
    expect((await lohn.kassenSeite(2027)).u1.jeMonat).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 100, 100, 100]);
  });

  it("zählt Monate als Werkstudent für die Jahresgrenze der Krankenversicherung nicht mit", async () => {
    const student = { ...PERSON, gruppe: "werkstudent" as const, monatsgehalt: 1400_00 };
    const id = await lohn.saveEmployee(actor, null, student);
    const oktober = await festschreiben(id, 10);
    // 1.400 € im Übergangsbereich, versichert nur in der Rentenversicherung
    expect(oktober).toMatchObject({ sv: { kv: { an: 0, ag: 0 }, pv: { an: 0, ag: 0 }, av: { an: 0, ag: 0 } }, mitarbeiter: { beitragsgruppen: "0100" } });
    await lohn.saveEmployee(actor, id, { ...PERSON, monatsgehalt: 5000_00 }, { gueltigAb: "2026-11" });
    await festschreiben(id, 11);
    await lohn.saveVortrag(actor, { employeeId: id, jahr: 2026, art: "vorarbeitgeber", werte: { arbeitslohn: 0 } });
    const { jahresstandVor } = await import("./jahresstand.ts");
    const { db } = await import("../../db/index.ts");
    const { jahresstand } = await jahresstandVor(db, (await lohn.getEmployee(id))!, 2026, 12, () => null);
    expect(jahresstand).toMatchObject({ svTage: 60, svTageKv: 30, beitragspflichtig: { kv: 5000_00, rvAv: 5000_00 + oktober.sv.bemessung.rvAv } });
  });

  it("liest besondere Beschäftigungen und Altersrenten beim Import aus den Schlüsseln", async () => {
    const zeilen = [
      ["Azubi", "102", "1111", "1000,00"],
      ["Werkstudent", "106", "0100", "1500,00"],
      ["Privat", "101", "0110", "7000,00"],
      ["Rente", "119", "3321", "2000,00"],
      ["Werk", "119", "1311", "2000,00"],
    ].map(([name, pgr, bgr, gehalt]) => `${name};Muster;01.02.2000;01.10.2026;${gehalt};${pgr};${bgr};1`);
    const csv = ["Vorname;Nachname;Geburtsdatum;Eintritt;Monatsgehalt;Personengruppe;Beitragsgruppen;Steuerklasse", ...zeilen].join("\n");
    const { CSV_IMPORT_FIELDS, readCsvTable, suggestMapping } = await import("@haben/import");
    const gelesen = readCsvTable(new TextEncoder().encode(csv), { encoding: "auto", delimiter: "auto" });
    if (!gelesen.ok) throw new Error(gelesen.error);
    const { db } = await import("../../db/index.ts");
    const plan = await lohn.planMitarbeiterImport(db, gelesen.table, suggestMapping(gelesen.table.header, CSV_IMPORT_FIELDS.mitarbeiter));
    expect(plan.map((z) => z.status)).toEqual(["neu", "neu", "neu", "neu", "neu"]);
    expect(plan.map(({ value }) => [value!.daten.gruppe, value!.daten.krankenversicherung, value!.daten.rente.art])).toEqual([
      ["azubi", "gesetzlich", ""],
      ["werkstudent", "gesetzlich", ""],
      ["", "privat", ""],
      ["", "gesetzlich", "altersvollrente"],
      ["", "gesetzlich", "versorgungswerk"],
    ]);
  });
});
