import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/* Dateien für die Prüfungen von Finanzamt und Rentenversicherung mit Postgres (docs/lohn-pruefung.md) */

const ERIKA: EmployeeInput = {
  vorname: "Erika",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1980-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: "ev",
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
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
  svNummer: "12120480m123",
  eintritt: "2026-11-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Prüfungen beim Lohn (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let sv: typeof import("../sv-meldungen/index.ts");
  let pruefung: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2027-01-20";

  beforeAll(async () => {
    sql = await setupTestDb();
    [lohn, sv, pruefung] = await Promise.all([import("../lohn/index.ts"), import("../sv-meldungen/index.ts"), import("./index.ts")]);
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_uv_tarifstellen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, finanzamt, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'Finanzamt Bremen', 'SKR04', 'soll', 'gmbh')`;
  });

  async function monat(month: number, zahltag: string, entgelt?: number) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag });
    const [p] = await sql<{ id: string }[]>`select id from payslips where year = 2026 and month = ${month} and locked_at is null`;
    if (entgelt) await lohn.entwurfNeuBerechnen(actor, { id: p!.id, entgelt });
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, zahltag);
    return p!.id;
  }

  async function dateien(zip: { strom: AsyncGenerator<Uint8Array> }): Promise<Record<string, string>> {
    const teile: Uint8Array[] = [];
    for await (const teil of zip.strom) teile.push(teil);
    return Object.fromEntries(Object.entries(unzipSync(Buffer.concat(teile))).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
  }
  const saetze = (csv: string, felder: string[]) => {
    const [kopf = "", ...zeilen] = csv.replace("\ufeff", "").trimEnd().split("\r\n");
    return zeilen.map((z) => felder.map((f) => z.split(";")[kopf.split(";").indexOf(f)]).join(" "));
  };

  it("gibt dem Finanzamt den Dezember mit Zahltag im Januar in beiden Jahren und eine Korrektur als Unterschied", async () => {
    await lohn.saveEmployee(actor, null, ERIKA);
    const november = await monat(11, "2026-11-27");
    await monat(12, "2027-01-05");
    await lohn.stornieren(actor, { id: november, grund: "Gehalt falsch" }, "2026-12-01");
    const [neu] = await sql<{ id: string }[]>`select id from payslips where month = 11 and locked_at is null`;
    if (neu) {
      await lohn.entwurfNeuBerechnen(actor, { id: neu.id, entgelt: 4100_00 });
      await lohn.festschreiben(actor, { id: neu.id, gegengeprueft: true }, "2026-12-01");
    } else await monat(11, "2026-11-27", 4100_00);

    const alt = await dateien(await pruefung.dlsLohnZip(2026, new Date("2027-01-20T10:00:00Z")));
    expect(Object.keys(alt).sort()).toEqual([
      "2026/arbeitgeberstammdaten.csv",
      "2026/arbeitnehmerstammdaten.csv",
      "2026/gdpdu-01-03-2019.dtd",
      "2026/index.xml",
      "2026/lohnartenabrechnungsdaten.csv",
      "2026/lohnartenstammdaten.csv",
      "2026/lohnkontendaten.csv",
      "2026/programminfo.csv",
      "2026/sozialversicherungsdaten.csv",
    ]);
    const konto = ["Abr_Jahr", "Abr_Mon", "Anm_Jahr", "Anm_Ztr", "Abr_Zahl", "St_Brutto"];
    expect(saetze(alt["2026/lohnkontendaten.csv"]!, konto)).toEqual(["2026 11 2026 11 1 4000,00", "2026 11 2026 11 2 100,00", "2026 12 2027 1 1 4000,00"]);
    expect(saetze(alt["2026/arbeitgeberstammdaten.csv"]!, ["AG_ST_Nr", "Betr_FA_Name", "BUFA_Nr_BFA"])).toEqual(["2460014512345 Finanzamt Bremen 2460"]);
    expect(alt["2026/index.xml"]).toContain("<Format>DD.MM.YYYY</Format>");

    const folgejahr = await dateien(await pruefung.dlsLohnZip(2027, new Date("2027-01-20T10:00:00Z")));
    expect(saetze(folgejahr["2027/lohnkontendaten.csv"]!, konto)).toEqual(["2026 12 2027 1 1 4000,00"]);
    expect(await pruefung.lohnpruefungSeite(2027)).toMatchObject({ dls: true, abrechnungen: 0, jahre: [2026] });
  });

  it("gibt der Rentenversicherung dieselben Beiträge wie die Beitragsnachweise", async () => {
    await lohn.saveEmployee(actor, null, ERIKA);
    await lohn.saveEmployee(actor, null, {
      ...ERIKA,
      vorname: "Mia",
      nachname: "Aushilfe",
      steuerId: "86095742719",
      art: "minijob",
      monatsgehalt: 520_00,
      krankenkasse: "",
      krankenkasseBetriebsnummer: "",
      kinderUnter25: 0,
      u1Satz: null,
      u2Satz: 0,
      personengruppe: "109",
      beitragsgruppen: "6100",
    });
    await lohn.abrechnen(actor, { year: 2026, month: 11, zahltag: "2026-11-27" });
    for (const p of await sql<{ id: string }[]>`select id from payslips`) await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, "2026-11-27");
    const inhalt = await dateien(await pruefung.rentenversicherungZip(2026, heute, new Date("2027-01-20T10:00:00Z")));
    expect(inhalt["LIESMICH.txt"]).toContain("keine Übermittlung im Verfahren euBP");
    const { beitragsnachweise } = await sv.ausfuellliste(2026, 11, heute);
    const cent = (text: string) => Math.round(Number(text.replace(",", ".")) * 100);
    const summen = new Map(saetze(inhalt["Beitragsabrechnung.csv"]!, ["Betriebsnummer", "Summe"]).map((z) => [z.split(" ")[0], cent(z.split(" ")[1]!)]));
    expect(beitragsnachweise.map((b) => [b.einzugsstelle.betriebsnummer, b.summe]).sort()).toEqual([...summen].sort());
    expect(Object.keys(inhalt).filter((n) => n.startsWith("Lohnkonten/"))).toHaveLength(2);
    expect((await pruefung.beitragsabrechnungDatei(2026, heute)).pdf.byteLength).toBeGreaterThan(1000);
  });

  it("sagt, wenn es für ein Jahr nichts gibt", async () => {
    await expect(pruefung.dlsLohnZip(2026, new Date())).rejects.toThrow("noch keine Abrechnung festgeschrieben");
    await expect(pruefung.dlsLohnZip(2020, new Date())).rejects.toThrow("Lohn ab 2025");
    await expect(pruefung.rentenversicherungZip(2026, heute, new Date())).rejects.toThrow("noch keine Abrechnung festgeschrieben");
  });
});
