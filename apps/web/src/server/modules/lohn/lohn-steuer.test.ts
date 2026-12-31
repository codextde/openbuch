import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * ELStAM und Lohnsteuer-Jahresausgleich mit Postgres (elstam.ts, jahresausgleich.ts): Anmeldung, Abruf ab einem Monat,
 * Ersatzverfahren ohne Steuer-ID, Erstattung mit dem Dezember bis in Buchung, Anmeldung, Lohnkonto und Bescheinigung.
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
  konfession: "ev",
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
const KEINE_BETRAEGE = { freibetrag: 0, freibetragJahr: 0, hinzurechnung: 0, hinzurechnungJahr: 0 };

describe.skipIf(!testDatabaseUrl)("Lohnsteuer: ELStAM und Jahresausgleich (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-12-30";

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
    )`truncate openbuch_elstam, openbuch_jahresausgleich, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
  });

  const zeile = async (month: number) => {
    const [p] = await sql`select p.* from payslips p where month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  async function monat(month: number) {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return zeile(month);
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);

  it("übernimmt abgerufene Merkmale ab ihrem Monat und rechnet offene Entwürfe neu", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const [mai, juni] = [await monat(5), await monat(6)];
    const anmeldung = { employeeId: id, art: "anmeldung" as const, datum: "2026-01-05", gueltigAb: "2026-01-01", hauptarbeitgeber: true };
    await lohn.elstamEintragen(actor, anmeldung, heute);
    await expect(lohn.elstamEintragen(actor, anmeldung, heute)).rejects.toThrow(/schon angemeldet/);

    const werte = { ...KEINE_BETRAEGE, steuerklasse: 3, faktor: 1000, kinderfreibetraege: 500, konfession: null };
    await lohn.elstamEintragen(actor, { employeeId: id, art: "abruf", datum: "2026-06-02", gueltigAb: "2026-06", werte }, heute);
    expect(await zeile(5)).toMatchObject({ lohnsteuer: mai.lohnsteuer });
    const neu = await zeile(6);
    expect(neu.lohnsteuer).toBeLessThan(juni.lohnsteuer);
    expect(neu.kirchensteuer).toBe(0);

    const stand = await lohn.elstamUebersicht(heute);
    expect(stand.personen[0]).toMatchObject({ status: "angemeldet", werte: { steuerklasse: 3, kinderfreibetraege: 500 } });
    const protokoll = await sql`select count(*)::int as n from audit_log where table_name = 'openbuch_elstam'`;
    expect(protokoll[0]!.n).toBe(2);
  });

  it("übernimmt rückwirkende Merkmale auch, wenn sie den heutigen gleichen", async () => {
    // Ab April schon Klasse III; der Abruf danach sagt: seit Februar
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, eintritt: "2025-01-01" });
    const werte = { ...KEINE_BETRAEGE, steuerklasse: 3, faktor: 1000, kinderfreibetraege: 0, konfession: "ev" as const };
    const abruf = { employeeId: id, art: "abruf" as const, datum: "2025-06-02", werte };
    await lohn.elstamEintragen(actor, { ...abruf, gueltigAb: "2025-04" }, heute);
    await lohn.elstamEintragen(actor, { ...abruf, gueltigAb: "2025-02" }, heute);
    const daten = await lohn.ladeLohndaten((await import("../../db/index.ts")).db, [id]);
    expect(daten.fassungen(id).map((f) => [f.gueltigAb, f.werte.steuerklasse])).toEqual([
      ["2025-01-01", 1],
      ["2025-02-01", 3],
      ["2025-04-01", 3],
    ]);
  });

  it("nennt vor dem Festschreiben die offene Anmeldung und die offene Monatsabfrage", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const punkte = async () => (await lohn.monatspruefung(2026, 12)).filter((p) => p.link === "/lohn/elstam").map((p) => p.text);
    expect(await punkte()).toEqual([
      "Die geänderten Steuermerkmale (ELStAM) für Dezember 2026 sind noch nicht abgefragt.",
      "Die Anmeldung bei den ELStAM ist nicht vermerkt.",
    ]);
    await lohn.elstamMonatVermerken(actor, { monat: "2026-12", datum: "2026-12-05" }, heute);
    await lohn.elstamMonatVermerken(actor, { monat: "2026-12", datum: "2026-12-06" }, heute);
    await lohn.elstamEintragen(actor, { employeeId: id, art: "anmeldung", datum: "2026-01-05", gueltigAb: "2026-01-01", hauptarbeitgeber: true }, heute);
    expect(await punkte()).toEqual([]);
  });

  it("schreibt ohne Steuer-ID nur nach dem Ersatzverfahren fest", async () => {
    const ohne = { ...PERSON, steuerId: "" };
    const id = await lohn.saveEmployee(actor, null, ohne);
    const maerz = await monat(3);
    await expect(fest(maerz.id)).rejects.toThrow(/Steuer-ID/);
    await lohn.saveEmployee(actor, id, { ...ohne, ohneSteuerId: "voraussichtlich" });
    await sql`delete from payslips where id = ${maerz.id}`;
    await fest((await monat(3)).id);
    // Ab dem vierten Kalendermonat endet die Frist (§ 39c Abs. 1 Satz 2 EStG)
    const april = await monat(4);
    await expect(fest(april.id)).rejects.toThrow(/Steuer-ID/);
    await sql`delete from payslips where id = ${april.id}`;
    await lohn.saveEmployee(actor, id, { ...ohne, ohneSteuerId: "klasse6", steuerklasse: 6 });
    const klasse6 = await monat(4);
    expect(klasse6.lohnsteuer).toBeGreaterThan(april.lohnsteuer);
    await fest(klasse6.id);
  });

  it("prüft die Angaben gegen die Simulation und speichert dabei nichts", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { xml, liste } = await lohn.elstamTestlauf({ employeeId: id, art: "anmeldung", hauptarbeitgeber: true });
    expect(xml).toContain("<Testmerker>700000001</Testmerker>");
    expect(liste.personen[0]!.idnr).toBe(PERSON.steuerId);
    expect(await sql`select from openbuch_elstam`).toHaveLength(0);
  });

  it("erstattet mit dem Dezember zu viel einbehaltene Lohnsteuer und zieht sie überall ab", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "zulage", von: "2026-09", intervall: "monatlich", betrag: 900_00 });
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) await fest((await monat(m)).id);
    const ohne = await monat(12);

    const wahl = { employeeId: id, jahr: 2026, durchfuehren: true };
    await expect(lohn.saveAusgleich(actor, wahl)).rejects.toThrow(/Bestätige/);
    const { personen, pflicht } = await lohn.ausgleichUebersicht(2026);
    expect(pflicht).toBe(false);
    const ergebnis = personen[0]!.ergebnis;
    if (!ergebnis?.ok) throw new Error("Ausgleich nicht möglich");
    const { lohnsteuer, soli, kirchensteuer } = ergebnis.erstattung;
    const zurueck = lohnsteuer + soli + kirchensteuer;
    expect(lohnsteuer).toBeGreaterThan(0);
    expect(kirchensteuer).toBeGreaterThan(0);

    await lohn.saveAusgleich(actor, { ...wahl, bestaetigt: true });
    const mit = await zeile(12);
    expect(mit).toMatchObject({ lohnsteuer: ohne.lohnsteuer, kirchensteuer: ohne.kirchensteuer });
    expect(mit.auszahlung - ohne.auszahlung).toBe(zurueck);
    await fest(mit.id);
    await expect(lohn.saveAusgleich(actor, { ...wahl, durchfuehren: false, grund: "auf Antrag" })).rejects.toThrow(/festgeschrieben/);

    const [jahr] = await sql`select sum(lohnsteuer)::int as lst, sum(kirchensteuer)::int as kist from payslips`;
    const anmeldung = await lohn.lstaOverview({ year: 2026, zeitraum: 12 }, heute);
    expect(anmeldung.kennzahlen).toMatchObject({
      kz42: { lfdJahr: ohne.lohnsteuer - lohnsteuer },
      kirche: { kz61: { lfdJahr: ohne.kirchensteuer - kirchensteuer } },
    });
    const [bescheinigung] = (await lohn.lstbUebersicht(2026, "2027-01-05")).mitarbeiter;
    expect(bescheinigung!.ergebnis).toMatchObject({ werte: { lohnsteuer: jahr!.lst - lohnsteuer, kirchensteuer: jahr!.kist - kirchensteuer } });
    // Verbindlichkeit gegenüber dem Finanzamt: einbehalten abzüglich der Erstattung
    const [konto] = await sql`select sum(l.credit - l.debit)::int as saldo from journal_lines l where l.account = '1741'`;
    expect(konto!.saldo).toBe(jahr!.lst + jahr!.kist - lohnsteuer - kirchensteuer);
  }, 240_000);

  it("nimmt den Jahresausgleich in der Korrektur zurück, wenn er nicht mehr erlaubt ist, aber nicht nach der Bescheinigung", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "zulage", von: "2026-09", intervall: "monatlich", betrag: 900_00 });
    await lohn.saveAusgleich(actor, { employeeId: id, jahr: 2026, durchfuehren: true, bestaetigt: true });
    for (const m of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) await fest((await monat(m)).id);
    const dezember = await zeile(12);
    const zurueck = dezember.bestandteile.find((b: { lohnart?: string }) => b.lohnart === "jahresausgleich").betrag;
    expect(zurueck).toBeGreaterThan(0);

    // Eine Woche unbezahlt im März heißt Großbuchstabe U: Den Ausgleich darf es dann nicht geben
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "unbezahlt", von: "2026-03-09", bis: "2026-03-13" });
    const offen = await lohn.neuZuRechnen(heute);
    expect(offen.map((o) => [o.month, o.ursache])).toEqual([
      [3, "fehlzeit"],
      [12, "fehlzeit"],
    ]);
    expect(offen[1]!.meldung).toContain("Großbuchstabe U");
    expect(await lohn.korrekturVorschau(actor, { id: dezember.id }, heute)).toMatchObject({ neu: null, ausgleich: true });

    const ohne = { id: dezember.id, jahresausgleich: false };
    const fehler = async (tag: string) => (await lohn.korrekturVorschau(actor, ohne, tag)).fehler;
    expect(await fehler(heute)).toBeNull();
    // Mit der Abrechnung für Februar ist Schluss (§ 42b Abs. 3 Satz 1 EStG)
    expect(await fehler("2027-02-28")).toBeNull();
    expect(await fehler("2027-03-01")).toContain("nur bis zum 28.02.2027");
    const bescheinigung = (art: string) =>
      sql`insert into lstb_submissions (employee_id, year, art, kind, angaben, datum, ok, code, message, request_xml, response_xml, server_response_xml)
        values (${id}, 2026, ${art}, 'portal', '{}', ${heute}, true, 0, '', '', '', '')`;
    await bescheinigung("neu");
    expect(await fehler(heute)).toContain("schon übermittelt");
    await expect(lohn.korrigieren(actor, { ...ohne, grund: "U", verrechnung: "getrennt", gegengeprueft: true }, heute)).rejects.toThrow("schon übermittelt");
    await bescheinigung("storno");

    await lohn.korrigieren(actor, { ...ohne, grund: "Großbuchstabe U", verrechnung: "getrennt", gegengeprueft: true, altBezahlt: true }, heute);
    expect((await zeile(12)).auszahlung).toBe(dezember.auszahlung - zurueck);
    expect((await lohn.ausgleichUebersicht(2026)).personen[0]).toMatchObject({ durchfuehren: false, grund: "Großbuchstabe U" });
    expect((await lohn.neuZuRechnen(heute)).map((o) => o.month)).toEqual([3]);
    const wieder = { id: (await zeile(12)).id, jahresausgleich: true, grund: "doch", verrechnung: "getrennt" as const, gegengeprueft: true };
    await expect(lohn.korrigieren(actor, wieder, heute)).rejects.toThrow("Bestätige");
  }, 300_000);

  it("nennt einen festgeschriebenen Dezember mit Jahresausgleich neben der Aktivrente zum Neurechnen (§ 42b Abs. 1 Satz 3 Nr. 4 EStG)", async () => {
    // Geboren am 3.3.1955, volle Rente: 4.500 € bis Juni, danach 3.000 €; 606,98 € wären zu Unrecht erstattet
    const rente = { art: "altersvollrente" as const, verzichtAb: null };
    const daten = { ...PERSON, geburtsdatum: "1955-03-03", konfession: null, monatsgehalt: 4500_00, rente, personengruppe: "119", beitragsgruppen: "3321" };
    const id = await lohn.saveEmployee(actor, null, daten);
    for (const m of [1, 2, 3, 4, 5, 6]) await fest((await monat(m)).id);
    await lohn.saveEmployee(actor, id, { ...daten, monatsgehalt: 3000_00 }, { gueltigAb: "2026-07" });
    for (const m of [7, 8, 9, 10, 11, 12]) await fest((await monat(m)).id);
    const dezember = await zeile(12);
    expect(dezember.bestandteile.some((b: { aktivrente?: number }) => b.aktivrente === 2000_00)).toBe(true);
    await lohn.saveAusgleich(actor, { employeeId: id, jahr: 2026, durchfuehren: true, bestaetigt: true }).catch(() => undefined);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);

    // Festgeschrieben, bevor OpenBuch die Aktivrente als Grund kannte
    const erstattung = { lohnsteuer: 606_98, soli: 0, kirchensteuer: 0 };
    const zeileAusgleich = {
      ...{ bezeichnung: "Lohnsteuer-Jahresausgleich 2026", betrag: 606_98, laufend: true, steuerpflichtig: false, pauschalBesteuert: false },
      ...{ svPflichtig: false, gesamtbrutto: false, lohnart: "jahresausgleich", wirkung: "netto", erstattung },
    };
    await ohneTrigger(sql, async (tx) => {
      await tx`insert into openbuch_jahresausgleich (employee_id, jahr, durchfuehren) values (${id}, 2026, true) on conflict do nothing`;
      await tx`update payslips set auszahlung = auszahlung + 60698, bestandteile = bestandteile || ${JSON.stringify([zeileAusgleich])}::text::jsonb where id = ${dezember.id}`;
    });
    const [offen, ...weitere] = await lohn.neuZuRechnen(heute);
    expect(weitere).toEqual([]);
    expect(offen).toMatchObject({ month: 12, ursache: "ausgleich", meldung: expect.stringContaining("Aktivrente") });
    const ohne = await lohn.korrekturVorschau(actor, { id: dezember.id, jahresausgleich: false }, heute);
    expect(ohne).toMatchObject({ fehler: null, differenz: { auszahlung: -606_98 } });
  }, 300_000);
});
