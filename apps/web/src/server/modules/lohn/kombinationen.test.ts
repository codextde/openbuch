import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Kurzarbeit, Pfändung, Betriebsrente, Zuschläge und besondere Gruppen im selben Monat, mit Postgres. Die Beträge ohne Datenbank stehen in
 * packages/core/src/openbuch/lohn-kombinationen.test.ts.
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
  monatsgehalt: 7000_00,
  krankenversicherung: "gesetzlich",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  personengruppe: "101",
  beitragsgruppen: "1111",
  svNummer: "12120490m123",
  eintritt: "2025-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  urlaubstage: 300,
};
const INKASSO = "DE02120300000000202051";
const HEUTE = "2026-12-31";

describe.skipIf(!testDatabaseUrl)("Themen der Lohnabrechnung im selben Monat (Postgres)", () => {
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
    await leeren(
      sql,
    )`truncate openbuch_pfaendungen, openbuch_kurzarbeit_antraege, openbuch_kurzarbeit_monate, openbuch_kurzarbeit, openbuch_urlaub_buchungen, openbuch_abwesenheiten, openbuch_lohn_korrekturen, openbuch_lohnangaben,
      openbuch_ueberweisung_vermerke, openbuch_sepa_abgaben, sepa_transfers, bank_accounts, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, iban)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh', ${INKASSO})`;
  });

  const kurzarbeitAbOktober = () =>
    lohn.saveKurzarbeit(actor, {
      ...{ grundlage: "einzeln", von: "2026-10", angezeigtAm: "2026-10-05", bescheidAm: "2026-10-20", kugNummer: "K12345678", ausfallNummer: "AA-1" },
    });
  const abrechnung = async (employeeId: string, month: number) =>
    (
      await sql`select p.* from payslips p where employee_id = ${employeeId} and month = ${month}
        and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`
    )[0]!;
  const abrechnen = async (month: number) => {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
  };
  async function festschreiben(employeeId: string, ...monate: number[]) {
    for (const month of monate) {
      await abrechnen(month);
      await lohn.festschreiben(actor, { id: (await abrechnung(employeeId, month)).id, gegengeprueft: true }, HEUTE);
    }
  }
  const summe = (p: Record<string, unknown>, lohnart: string) =>
    (p.bestandteile as { lohnart?: string; betrag: number }[]).filter((b) => b.lohnart === lohnart).reduce((s, b) => s + b.betrag, 0);
  const saldo = async (konto: string) =>
    (await sql`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account = ${konto}`)[0]!.saldo;
  const dritte = async (month: number) => (await sv.lohnAbgaben(2026, month, HEUTE)).filter((a) => a.art === "dritte");

  it("korrigiert die Pfändung in einem Monat mit Kurzarbeit und lässt Kurzarbeitergeld und Antrag, wie sie sind", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const kurzarbeitId = await kurzarbeitAbOktober();
    const pfaendung = {
      ...{ employeeId: id, art: "pfaendung" as const, glaeubiger: "Muster Inkasso", zugestelltAm: "2026-10-05", ab: "2026-10" },
      ...{ forderung: 1000_00, iban: INKASSO },
    };
    const pid = await lohn.savePfaendung(actor, pfaendung);
    // Oktober 2026: 22 Arbeitstage zu acht Stunden, die Hälfte fällt aus
    await lohn.saveKurzarbeitMonat(actor, { employeeId: id, kurzarbeitId, monat: "2026-10", sollStunden: 176_00, ausfall: 88_00 });
    await festschreiben(id, 10);
    const vorher = await abrechnung(id, 10);
    const { kug } = vorher.sv.kurzarbeit;
    // Aus 3.500 € bleiben abgerundet 2.330 € netto: 7/10 von 2.330,00 − 1.587,40 €
    expect(summe(vorher, "pfaendung")).toBe(-519_82);
    expect(await saldo("1544")).toBe(kug);
    await lohn.vermerkeKurzarbeitAntrag(actor, { id: kurzarbeitId, monat: "2026-10", gestelltAm: "2026-11-10" }, HEUTE);
    const [konto] = await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE12500105170648489890') returning id`;
    const [offen] = await dritte(10);
    await sv.createAbgabenTransfer(
      actor,
      {
        ...{ bankAccountId: konto!.id, executionDate: HEUTE, year: 2026, month: 10 },
        abgaben: [{ gegenstand: offen!.gegenstand, iban: offen!.iban, betrag: offen!.offen }],
      },
      HEUTE,
      new Date("2026-12-31T08:00:00Z"),
    );

    // Eine Unterhaltspflicht: 5/10 von 2.330,00 − 1.587,40 − 597,42 €
    await lohn.savePfaendung(actor, { ...pfaendung, id: pid, unterhaltspflichten: 1 });
    await lohn.korrigieren(
      actor,
      { id: vorher.id, grund: "Unterhaltspflicht nachgewiesen", verrechnung: "getrennt", gegengeprueft: true, altBezahlt: true },
      HEUTE,
    );
    const nachher = await abrechnung(id, 10);
    expect(summe(nachher, "pfaendung")).toBe(-72_59);
    expect(nachher.auszahlung - vorher.auszahlung).toBe(519_82 - 72_59);
    expect(nachher.sv.kurzarbeit).toEqual(vorher.sv.kurzarbeit);
    expect(await saldo("1544")).toBe(kug);
    const [monat] = (await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate;
    expect(monat).toMatchObject({ summe: kug, festgeschrieben: 1, antrag: { betrag: kug, geaendert: false } });
    expect(await dritte(10)).toMatchObject([{ empfaenger: "Muster Inkasso", betrag: 72_59, offen: 72_59 - 519_82, guthaben: true }]);
    expect((await lohn.mitarbeiterSeite(id))!.pfaendungen).toMatchObject([{ einbehalten: 72_59, angerechnet: 519_82 }]);
  });

  it("rechnet Zuschläge im Urlaub mit den Stunden, die in der Kurzarbeit übrig blieben", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 3480_00 });
    const kurzarbeitId = await kurzarbeitAbOktober();
    // 40 Stunden Nacht mit 25 % von 20 €, jeden Monat 200 €
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "nachtzuschlag", von: "2026-09", menge: 40_00, intervall: "monatlich" });
    await lohn.saveKurzarbeitMonat(actor, { employeeId: id, kurzarbeitId, monat: "2026-10", sollStunden: 176_00, ausfall: 88_00 });
    await festschreiben(id, 9, 10, 11);
    await lohn.saveAbwesenheit(actor, { employeeId: id, art: "urlaub", von: "2026-12-07", bis: "2026-12-11" });
    const offen = async () => (await lohn.zuschlaegeDesMonats(2026, 12))[0]!.offen;
    // 600 € in 176 + 88 + 168 Stunden: 40 Stunden Urlaub und acht am 25. Dezember
    expect(await offen()).toMatchObject([
      { lohnart: "zuschlag_urlaub", betrag: 55_56 },
      { lohnart: "zuschlag_feiertag", betrag: 11_11 },
    ]);
    // Ist auch der Dezember verkürzt, bleibt der Urlaub; wie viel am Feiertag ausgefallen wäre, weiß nur der Betrieb
    await lohn.saveKurzarbeitMonat(actor, { employeeId: id, kurzarbeitId, monat: "2026-12", sollStunden: 184_00, ausfall: 40_00 });
    expect(await offen()).toMatchObject([
      { lohnart: "zuschlag_urlaub", betrag: 55_56 },
      { lohnart: "zuschlag_feiertag", betrag: null, rechnung: [expect.stringContaining("In diesem Monat ist Kurzarbeit")] },
    ]);
  });

  it("zahlt den Urlaub beim Austritt vom ganzen Gehalt aus, auch wenn ein Teil in die Betriebsrente geht", async () => {
    const vorsorge = [
      {
        ...{ id: "11111111-1111-4111-8111-111111111111", weg: "direktversicherung" as const, anbieter: "Muster Leben", vertragsnummer: "DV 1" },
        ...{ ab: "2026-01-01", umwandlung: 100_00, iban: INKASSO },
      },
    ];
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 3500_00, vorsorge, austritt: "2026-10-31" });
    const werte = { arbeitslohn: 30_600_00, svTage: 270, svKv: 30_600_00, svRvAv: 30_600_00, bavNr63: 900_00 };
    await lohn.saveVortrag(actor, { employeeId: id, jahr: 2026, art: "system", bisMonat: 9, werte });
    const { abgeltung } = (await lohn.abwesenheitenDerPerson(id, HEUTE))!;
    // 3 × 3.500 € durch 65 Arbeitstage
    expect(abgeltung).toMatchObject({ jeTag: 161_54, monat: "2026-10" });
    await lohn.urlaubAbgelten(actor, { employeeId: id, tage: 50, betrag: 807_70, monat: "2026-10" }, HEUTE);
    await festschreiben(id, 10);
    const p = await abrechnung(id, 10);
    expect(p).toMatchObject({ brutto: 4207_70, steuer_brutto: 4207_70, sv_brutto: 4207_70 });
    // 100 € und 15 % Zuschuss der Firma
    expect(await dritte(10)).toMatchObject([{ empfaenger: "Muster Leben", betrag: 115_00 }]);
  });

  it("zählt Auszubildende nicht mit und bietet nur an, wer Kurzarbeitergeld bekommen kann", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const weitere = { steuerId: "", svNummer: "", personengruppe: "", beitragsgruppen: "" };
    const azubi = await lohn.saveEmployee(actor, null, { ...PERSON, ...weitere, nachname: "Azubi", gruppe: "azubi", monatsgehalt: 1200_00 });
    await lohn.saveEmployee(actor, null, { ...PERSON, ...weitere, nachname: "Lehre", gruppe: "azubi", monatsgehalt: 1100_00 });
    await lohn.saveEmployee(actor, null, { ...PERSON, ...weitere, nachname: "Studium", gruppe: "werkstudent", monatsgehalt: 1200_00 });
    const kurzarbeitId = await kurzarbeitAbOktober();
    await lohn.saveKurzarbeitMonat(actor, { employeeId: id, kurzarbeitId, monat: "2026-10", sollStunden: 176_00, ausfall: 88_00 });
    await abrechnen(10);
    const [monat] = (await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate;
    expect(monat!.personen.map((p) => p.id)).toEqual([id]);
    // Ein Drittel von zwei Personen; mit den beiden Auszubildenden wären es vier und zwei nötig (§ 96 Abs. 1 Nr. 4 SGB III)
    expect(monat!.erfordernis).toEqual({ betroffen: 1, noetig: 1, erfuellt: true });
    const eintrag = { employeeId: azubi, kurzarbeitId, monat: "2026-10", sollStunden: 176_00, ausfall: 88_00 };
    await expect(lohn.saveKurzarbeitMonat(actor, eintrag)).rejects.toThrow("§ 19 Abs. 1 Nr. 2 BBiG");
  });
});
