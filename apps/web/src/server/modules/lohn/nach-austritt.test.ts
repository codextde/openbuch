import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Einmaliges nach dem Austritt mit Postgres (jahresstand.ts, berechnung.ts): Lohn bei anderen nach der Angabe der Person oder
 * hochgerechnet (R 39b.6 Abs. 3 LStR), Urlaubsabgeltung im Jahr danach (§ 23a Abs. 4 SGB IV), Liste der neu zu rechnenden Monate.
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
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Lohn nach dem Austritt (Postgres)", () => {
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
    await leeren(
      sql,
    )`truncate openbuch_lohn_vortraege, openbuch_lohnangaben, openbuch_krankenkassen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const zeile = async (year: number, month: number) => {
    const [p] = await sql`select p.* from payslips p where month = ${month} and year = ${year}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  async function monat(year: number, month: number) {
    const r = await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return zeile(year, month);
  }
  const fest = (id: string, heute: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);

  it("rechnet die Steuer im selben Jahr hoch oder nach der Angabe und nennt alte Monate, die ohne beides gerechnet sind", async () => {
    const heute = "2026-09-30";
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, austritt: "2026-06-30" });
    for (const m of [1, 2, 3, 4, 5, 6]) await fest((await monat(2026, m)).id, heute);
    const praemie = { employeeId, lohnart: "praemie", von: "2026-09", betrag: 3000_00 };
    const bezug = await lohn.saveLohnangabe(actor, praemie);
    expect((await monat(2026, 9)).lohnsteuer).toBe(704_00);
    await lohn.saveLohnangabe(actor, { ...praemie, id: bezug, nachAustritt: 0 });
    const september = await zeile(2026, 9);
    expect(september).toMatchObject({ lohnsteuer: 526_00, brutto: 3000_00, sv_tage: 0 });
    expect((await lohn.mitarbeiterSeite(employeeId))!.vortraege).toMatchObject([{ art: "nach_austritt", jahr: 2026, werte: { arbeitslohn: 0 } }]);
    await fest(september.id, heute);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);

    // Wie vor dieser Regel: 526 €, ohne nach dem Lohn bei anderen gefragt zu haben
    await sql`delete from openbuch_lohn_vortraege`;
    await ohneTrigger(sql, (tx) => tx`update payslips set bestandteile = jsonb_build_array((bestandteile -> 0) - 'nachAustritt') where id = ${september.id}`);
    expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 9, ursache: "jahreslohn", differenz: { lohnsteuer: 178_00, auszahlung: -178_00 } }]);
  }, 240_000);

  it("lässt den September mit 704,00 € richtig hochgerechnet, wenn die Angabe 0 erst zur zweiten Zahlung im November kommt (R 39b.6 Abs. 3 Satz 3 LStR)", async () => {
    const heute = "2026-11-27";
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, austritt: "2026-06-30" });
    for (const m of [1, 2, 3, 4, 5, 6]) await fest((await monat(2026, m)).id, heute);
    const praemie = { employeeId, lohnart: "praemie", von: "2026-09", betrag: 3000_00 };
    await lohn.saveLohnangabe(actor, praemie);
    const september = await monat(2026, 9);
    expect(september.lohnsteuer).toBe(704_00);
    await fest(september.id, heute);
    await lohn.saveLohnangabe(actor, { ...praemie, von: "2026-11", betrag: 1000_00, nachAustritt: 0 });
    const november = await monat(2026, 11);
    expect(november.bestandteile[0]).toMatchObject({ nachAustritt: 0 });
    await fest(november.id, heute);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);

    // Auch wer den September aus anderem Grund korrigiert, ändert seine Steuer nicht
    const vorschau = await lohn.korrekturVorschau(actor, { id: september.id }, heute);
    expect(vorschau).toMatchObject({ fehler: null, geaendert: false, neu: { lohnsteuer: 704_00 } });
  }, 240_000);

  it("nimmt für Beiträge nach dem Austritt den Zusatzbeitrag des letzten Arbeitsmonats (§ 23a Abs. 2 SGB IV): 2,45 % von 2.000,00 € je zur Hälfte sind 24,50 €", async () => {
    const heute = "2026-10-30";
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, zusatzbeitrag: 245, austritt: "2026-06-30" });
    for (const m of [1, 2, 3, 4, 5, 6]) await fest((await monat(2026, m)).id, heute);
    const praemie = { employeeId, lohnart: "praemie", betrag: 2000_00, nachAustritt: 0 };
    await lohn.saveLohnangabe(actor, { ...praemie, von: "2026-08" });
    const august = await monat(2026, 8);
    expect(august.sv).toMatchObject({ kvZusatz: { an: 24_50, ag: 24_50 } });
    await fest(august.id, heute);

    const [kasse] = await lohn.listKassen();
    await lohn.saveKassensatz(actor, {
      kasseId: kasse!.id,
      gueltigAb: "2026-07-01",
      zusatzbeitrag: 310,
      u1Tarife: [{ erstattung: 8000, satz: 160 }],
      u1Erstattung: 8000,
      u2: 44,
    });
    // Nur die Steuer folgt dem Satz im Monat der Zahlung (R 39b.6 Abs. 3 Satz 1 LStR), die Beiträge bleiben
    expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 8, differenz: { lohnsteuer: -4_00, svArbeitnehmer: 0, svArbeitgeber: 0 } }]);
    await lohn.saveLohnangabe(actor, { ...praemie, von: "2026-10" });
    // Mit den 3,10 % des Zahlungsmonats wären es 31,00 €
    expect((await monat(2026, 10)).sv).toMatchObject({ kvZusatz: { an: 24_50, ag: 24_50 } });
  }, 240_000);

  it("nimmt nach dem Umstieg im Jahr die Sätze des letzten vorgetragenen Monats", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, zusatzbeitrag: 245, austritt: "2026-06-30" });
    const [kasse] = await lohn.listKassen();
    const tarif = { u1Tarife: [{ erstattung: 8000, satz: 160 }], u1Erstattung: 8000, u2: 44 };
    await lohn.saveKassensatz(actor, { kasseId: kasse!.id, gueltigAb: "2026-07-01", zusatzbeitrag: 310, ...tarif });
    const werte = { arbeitslohn: 21_000_00, svTage: 180, svKv: 21_000_00, svRvAv: 21_000_00 };
    await lohn.saveVortrag(actor, { employeeId, jahr: 2026, art: "system", bisMonat: 6, werte });
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "praemie", von: "2026-10", betrag: 2000_00, nachAustritt: 0 });
    expect((await monat(2026, 10)).sv).toMatchObject({ kvZusatz: { an: 24_50, ag: 24_50 } });
  }, 240_000);

  it("zahlt eine Urlaubsabgeltung im Jahr danach: bis März zum letzten Monat, ab April beitragsfrei, versteuert im Jahr der Zahlung", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, eintritt: "2026-09-01", austritt: "2026-10-31" });
    await lohn.saveVortrag(actor, { employeeId, jahr: 2026, art: "vorarbeitgeber", werte: { arbeitslohn: 0 } });
    for (const m of [9, 10]) await fest((await monat(2026, m)).id, "2026-10-30");
    const abgeltung = { employeeId, lohnart: "urlaubsabgeltung", von: "2027-02", betrag: 900_00 };
    await expect(lohn.saveLohnangabe(actor, abgeltung)).resolves.toBeDefined();
    const ohne = await lohn.abrechnen(actor, { year: 2027, month: 2, zahltag: "2027-02-26" });
    expect(ohne.fehler).toMatchObject([{ meldung: expect.stringContaining("was sie 2027 voraussichtlich bei anderen Arbeitgebern verdient") }]);

    await sql`delete from openbuch_lohnangaben`;
    await lohn.saveLohnangabe(actor, { ...abgeltung, nachAustritt: 0 });
    const februar = await monat(2027, 2);
    // Sätze von 2026: KV 7,3 %, Zusatzbeitrag 1,45 %, PV 2,4 %, RV 9,3 %, AV 1,3 %; unter dem Grundfreibetrag keine Lohnsteuer
    expect(februar.sv).toMatchObject({ einmalig: { vorjahr: 2026 }, rv: { an: 83_70 }, av: { an: 11_70 }, pv: { an: 21_60 } });
    expect(februar).toMatchObject({ brutto: 900_00, lohnsteuer: 0, auszahlung: 900_00 - (65_70 + 13_05 + 21_60 + 83_70 + 11_70) });
    await fest(februar.id, "2027-02-26");

    await lohn.saveLohnangabe(actor, { ...abgeltung, von: "2027-04", betrag: 500_00 });
    const april = await monat(2027, 4);
    expect(april.sv).toMatchObject({ arbeitnehmer: 0, arbeitgeber: 0 });
    expect(april).toMatchObject({ brutto: 500_00, auszahlung: 500_00 });
    // Eine Bescheinigung je Monat der Zahlung
    const [b] = (await lohn.lstbUebersicht(2027, "2027-03-05")).mitarbeiter;
    expect(b!.ergebnis).toMatchObject({ status: "offen", meldung: expect.stringContaining("April") });
  }, 240_000);

  it("weist 1.200,00 € Urlaubsabgeltung im April nach dem Austritt im November überall beitragsfrei aus, die Unfallversicherung zählt sie (§ 23a Abs. 4 SGB IV)", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, eintritt: "2026-11-01", austritt: "2026-11-30" });
    await fest((await monat(2026, 11)).id, "2026-11-30");
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "urlaubsabgeltung", von: "2027-04", betrag: 1200_00, nachAustritt: 0 });
    const april = await monat(2027, 4);
    expect(april.sv).toMatchObject({ arbeitnehmer: 0, arbeitgeber: 0 });
    expect(april.bestandteile).toMatchObject([{ lohnart: "urlaubsabgeltung", betrag: 1200_00, svPflichtig: false, steuerpflichtig: true }]);
    await fest(april.id, "2027-04-30");

    const { abrechnungDokument } = await import("./abrechnung-pdf.ts");
    const { db, schema } = await import("../../db/index.ts");
    const gespeichert = (await db.select().from(schema.payslips)).find((p) => p.id === april.id)!;
    expect((await abrechnungDokument(gespeichert, { entwurf: false, heute: "2027-04-30" })).betraege).toMatchObject({ brutto: 1200_00, svBrutto: 0 });
    expect((await lohn.lohnjournalSeite(2027, 4)).journal.summe).toMatchObject({ brutto: 1200_00, svBrutto: 0, kosten: 1200_00 });
    const { abrechnungen } = await (await import("./sv-daten.ts")).svLohnDaten();
    expect(abrechnungen.map((a) => [a.jahr, a.svBrutto, a.nurUnfall])).toEqual([
      [2026, 3500_00, 0],
      [2027, 0, 1200_00],
    ]);
    const vorschau = await lohn.korrekturVorschau(actor, { id: april.id, neu: [{ lohnart: "praemie", betrag: 100_00 }] }, "2027-04-30");
    expect(vorschau.folgen.map((f) => f.titel)).toContain("Entgelt in der Unfallversicherung: +100,00\u00a0€");
    expect(vorschau.folgen.map((f) => f.titel).join(" ")).not.toContain("Beitragspflichtiges Entgelt");
  }, 240_000);
});
