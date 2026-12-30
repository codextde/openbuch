import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Der Monat als Ganzes: Betriebsdaten, Prüfung vor dem Festschreiben, gemeinsames Festschreiben, was danach ansteht */

const LENA: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-05-12",
  steuerId: "86095742719",
  svNummer: "12120480m131",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2027-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const MIA: EmployeeInput = {
  ...LENA,
  vorname: "Mia",
  nachname: "Aushilfe",
  steuerId: "57549285017",
  art: "minijob",
  monatsgehalt: 600_00,
  arbeitszeit: [500, 500, 0, 0, 0, 0, 0],
};

describe.skipIf(!testDatabaseUrl)("Lohnlauf eines Monats (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sv: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2027-01-28";
  const januar = { year: 2027, month: 1 };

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
    )`truncate payslip_cancellations, payslips, payroll_runs, employees, openbuch_lohnbuchung_stornos, openbuch_lohnbuchung_zeilen, openbuch_lohnbuchungen, journal_lines, journal_entries, company, openbuch_einstellungen cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const abrechnen = () => lohn.abrechnen(actor, { ...januar, zahltag: "2027-01-29" });
  // Die Punkte zu den ELStAM prüft lohn-steuer.test.ts
  const punkte = async () => (await lohn.monatspruefung(2027, 1)).filter((p) => p.link !== "/lohn/elstam").map((p) => [p.schwere, p.wer, p.text]);

  it("prüft Mindestlohn, Pflichtangaben, Vormonat und Betriebsnummer, jeweils mit dem Weg zur Stelle", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...LENA, svNummer: "", steuerId: "", monatsgehalt: 2500_00 });
    await abrechnen();
    expect(await punkte()).toEqual([
      ["sperrt", "Lena Beispiel", "Steuer-ID fehlt."],
      [
        "auffaellig",
        "Lena Beispiel",
        expect.stringMatching(/^2\.500,00\s€ liegen unter dem Mindestlohn: 40,00 Stunden in der Woche zu 14,60\s€ sind 2\.530,67\s€ im Monat\.$/),
      ],
      ["offen", "", expect.stringContaining("Betriebsnummer der Firma fehlt")],
      ["offen", "Lena Beispiel", "Die Versicherungsnummer fehlt noch."],
    ]);
    expect((await lohn.monatspruefung(2027, 1))[0]?.link).toBe(`/lohn/mitarbeiter/${id}`);
    // Behoben, aber der Entwurf ist noch der alte; neu gerechnet ist nichts mehr offen
    await lohn.saveLohnbetrieb(actor, { betriebsnummer: "12345674" });
    await lohn.saveEmployee(actor, id, LENA);
    expect(await punkte()).toEqual([["sperrt", "Lena Beispiel", expect.stringContaining("seit dem Entwurf geändert")]]);
    const [entwurf] = await sql`select id from payslips`;
    await lohn.entwurfNeuBerechnen(actor, { id: entwurf!.id });
    expect(await punkte()).toEqual([]);
    // Ein Vermerk nach dem Entwurf: Der Lauf schreibt den Monat nicht fest
    await lohn.saveLohnVermerke(actor, id, [{ von: "2027-01", bis: null, grund: "extern" }]);
    expect(await punkte()).toEqual([["sperrt", "Lena Beispiel", expect.stringContaining("kein Lohn in OpenBuch")]]);
    expect(await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute)).toEqual({
      festgeschrieben: 0,
      fehler: [{ name: "Lena Beispiel", meldung: expect.stringContaining("kein Lohn in OpenBuch") }],
    });
  });

  it("sagt, wenn ein Lohnbüro den Monat schon abgerechnet hat", async () => {
    await lohn.saveLohnbetrieb(actor, { betriebsnummer: "12345674" });
    await lohn.saveEmployee(actor, null, LENA);
    const buero = await import("../lohnbuero/index.ts");
    const id = crypto.randomUUID();
    const zeilen = [
      { art: "gehaelter" as const, betrag: 3500_00 },
      { art: "netto" as const, betrag: 3500_00 },
    ];
    expect(await buero.lohnbuchungBuchen(actor, { id, monat: "2027-01", zahltag: "2027-01-29", zeilen })).toEqual({ ok: true, id });
    expect((await lohn.monatspruefung(2027, 1)).filter((p) => p.link !== "/lohn/elstam")).toEqual([
      { schwere: "auffaellig", wer: "", text: expect.stringContaining("Lohn aus einem Lohnbüro gebucht"), link: `/lohn/buchungen/${id}` },
    ]);
    expect(await buero.lohnbuchungStornieren(actor, { id, grund: "falscher Monat" })).toEqual({ ok: true });
    expect(await punkte()).toEqual([]);
  });

  it("meldet einen Sprung gegenüber dem Vormonat und lässt Vermerkte aus", async () => {
    await lohn.saveLohnbetrieb(actor, { betriebsnummer: "12345674" });
    const id = await lohn.saveEmployee(actor, null, { ...LENA, eintritt: "2026-01-01" });
    await lohn.abrechnen(actor, { year: 2026, month: 12, zahltag: "2026-12-28" });
    await lohn.saveEmployee(actor, id, { ...LENA, eintritt: "2026-01-01", monatsgehalt: 3800_00 }, { gueltigAb: "2027-01" });
    await abrechnen();
    expect(await punkte()).toEqual([["auffaellig", "Lena Beispiel", expect.stringMatching(/^Brutto 3\.800,00\s€ statt 3\.500,00\s€ im Dezember 2026\.$/)]]);
    await sql`delete from payslips where year = 2027`;
    await lohn.saveLohnVermerke(actor, id, [{ von: "2027-01", bis: null, grund: "ruhend" }]);
    expect(await punkte()).toEqual([]);
  });

  it("schreibt alle Entwürfe zusammen fest, nennt den einen, der nicht geht, und holt nur ihn beim zweiten Mal nach", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const mia = await lohn.saveEmployee(actor, null, { ...MIA, steuerId: "" });
    await abrechnen();
    expect(await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute)).toEqual({
      festgeschrieben: 1,
      fehler: [{ name: "Mia Aushilfe", meldung: "Für die Entgeltbescheinigung fehlt: Steuer-ID." }],
    });
    await lohn.saveEmployee(actor, mia, MIA);
    const [entwurf] = await sql`select id from payslips where employee_id = ${mia}`;
    await lohn.entwurfNeuBerechnen(actor, { id: entwurf!.id });
    expect(await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute)).toEqual({ festgeschrieben: 1, fehler: [] });
    expect(await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute)).toEqual({ festgeschrieben: 0, fehler: [] });
    const [gebucht] = await sql`select count(*)::int as n from journal_entries where description like 'Lohn Januar 2027%'`;
    expect(gebucht!.n).toBe(2);
  });

  it("verlangt für Stufe C die Gegenprüfung auch beim ganzen Monat", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    await abrechnen();
    expect(await lohn.monatFestschreiben(actor, januar, heute)).toEqual({
      festgeschrieben: 0,
      fehler: [{ name: "Lena Beispiel", meldung: expect.stringContaining("gegengeprüft") }],
    });
  });

  it("zeigt nach dem Festschreiben Löhne, Beiträge je Kasse, Meldungen und Lohnsteuer mit Termin und Betrag", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    await lohn.saveEmployee(actor, null, MIA);
    expect(await sv.monatsfolgen(2027, 1, heute)).toEqual([]);
    await abrechnen();
    await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute);
    const [summen] = await sql`select sum(auszahlung)::int as aus, sum(lohnsteuer + soli + kirchensteuer)::int as steuer,
      sum(sv_arbeitnehmer + sv_arbeitgeber)::int as beitraege from payslips`;
    const folgen = await sv.monatsfolgen(2027, 1, heute);
    const finde = (text: string) => folgen.find((f) => f.text.includes(text));
    expect(finde("Löhne überweisen")).toMatchObject({ bis: "2027-01-29", betrag: summen!.aus, erledigt: null });
    expect(finde("Lohnsteuer Januar 2027")).toMatchObject({
      bis: "2027-02-10",
      betrag: summen!.steuer,
      erledigt: false,
      link: "/lohn/anmeldung/2027-01",
    });
    const nachweise = folgen.filter((f) => f.text.startsWith("Beitragsnachweis"));
    expect(nachweise.map((f) => f.text).sort()).toEqual(["Beitragsnachweis Minijob-Zentrale abgeben", "Beitragsnachweis Techniker Krankenkasse abgeben"]);
    expect(nachweise.reduce((s, f) => s + f.betrag!, 0)).toBe(summen!.beitraege);
    expect(folgen.filter((f) => f.text.startsWith("Anmeldung"))).toHaveLength(2);
    expect(folgen.map((f) => f.bis)).toEqual(folgen.map((f) => f.bis).toSorted());
  });

  it("führt die Sofortmeldung nach dem Wirtschaftszweig: Frist zum Eintritt, ohne Pflicht gar nicht", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    const sofort = async () => (await sv.ausfuellliste(2027, 1, heute)).meldungen.filter((m) => m.art === "sofortmeldung").map((m) => m.frist);
    expect(await sofort()).toEqual([null]);
    await lohn.saveLohnbetrieb(actor, { branche: "gast" });
    expect(await sofort()).toEqual(["2027-01-01"]);
    await lohn.saveLohnbetrieb(actor, { branche: "keiner" });
    expect(await sofort()).toEqual([]);
  });

  it("erinnert zum eingestellten Tag an den Lohnlauf, bis der Monat festgeschrieben ist", async () => {
    await lohn.saveEmployee(actor, null, LENA);
    expect(await lohn.lohnlaufFristen("2026-12-29")).toEqual([]);
    await lohn.saveLohnbetrieb(actor, { erinnerungstag: 20 });
    // Lena beginnt erst im Januar
    expect(await lohn.lohnlaufFristen("2026-12-29")).toMatchObject([
      { id: "lohnlauf-2027-01", datum: "2027-01-20", titel: "Lohn Januar 2027 abrechnen", erledigt: false },
    ]);
    await abrechnen();
    await lohn.monatFestschreiben(actor, { ...januar, gegengeprueft: true }, heute);
    expect(await lohn.lohnlaufFristen(heute)).toMatchObject([
      { id: "lohnlauf-2027-01", erledigt: true },
      { id: "lohnlauf-2027-02", erledigt: false },
    ]);
  });

  it("nimmt für die Lohnsteuer-Anmeldung die eigene Steuernummer und lehnt eine ungültige ab", async () => {
    await expect(lohn.saveLohnbetrieb(actor, { lohnsteuernummer: "12" })).rejects.toThrow(/Steuernummer der Betriebsstätte/);
    await sql`update company set steuernummer = ''`;
    const fehler = async () => (await lohn.lstaOverview({ year: 2027, zeitraum: 1 }, heute)).issues.filter((i) => i.companyData).length;
    expect(await fehler()).toBe(1);
    await lohn.saveLohnbetrieb(actor, { lohnsteuernummer: "60/145/54321" });
    expect(await fehler()).toBe(0);
  });

  it("zählt zum Jahreswechsel auf, was sich je Person und Kasse ändert", async () => {
    await lohn.saveEmployee(actor, null, { ...LENA, eintritt: "2026-01-01" });
    await lohn.saveEmployee(actor, null, { ...LENA, vorname: "Kim", steuerId: "", eintritt: "2026-01-01", monatsgehalt: 620_00, arbeitszeit: [] });
    const wechsel = await lohn.jahreswechsel(2027);
    expect(wechsel.filter((p) => p.wer === "Kim Beispiel").map((p) => p.text)).toEqual([
      expect.stringMatching(/^620,00\s€ im Monat sind ab Januar 2027 ein Minijob \(Grenze 633,00\s€\)/),
      expect.stringContaining("Gelten 2027 noch"),
    ]);
    expect(wechsel.find((p) => p.wer === "Lena Beispiel")?.text).toMatch(
      /^Techniker Krankenkasse: Gelten 2027 noch Zusatzbeitrag 2,9\d?\s%, U1 1,6\d?\s%, U2 0,44\s%\?$/,
    );
    expect(wechsel.map((p) => p.link)).toContain("/lohn/bescheinigung/2026");
  });
});
