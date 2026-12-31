import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { EmployeeInput } from "../employees.ts";

/*
 * Lohnjournal mit Postgres: Zeilen aus den festgeschriebenen Abrechnungen, Summen je Kostenstelle, Monat und Jahr, und der
 * Abgleich mit dem, was auf den Verbindlichkeiten gebucht ist. Alle Personen sind erfunden.
 */

const MAX: EmployeeInput = {
  ...{ vorname: "Max", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1980-04-12" },
  ...{ steuerId: "47291830467", steuerklasse: 1, konfession: null, art: "beschaeftigt", monatsgehalt: 4000_00, krankenversicherung: "gesetzlich" },
  ...{ zusatzbeitrag: 290, krankenkasse: "Techniker Krankenkasse", krankenkasseBetriebsnummer: "15027365", kinderlosenzuschlag: false, kinderUnter25: 1 },
  ...{ u1Satz: 160, u2Satz: 44, personengruppe: "101", beitragsgruppen: "1111", taetigkeitsschluessel: "431143111", svNummer: "12120480m123" },
  ...{ eintritt: "2026-01-01", iban: "DE89 3704 0044 0532 0130 00", kostenstelle: "LADEN" },
};
const MIA: EmployeeInput = {
  ...{ ...MAX, vorname: "Mia", nachname: "Aushilfe", steuerId: "57549285017", art: "minijob", monatsgehalt: 520_00, kostenstelle: "" },
  ...{ personengruppe: "109", beitragsgruppen: "6100", u1Satz: 80, u2Satz: 22, kinderUnter25: 0 },
};

describe.skipIf(!testDatabaseUrl)("Lohnjournal (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let lohn: typeof import("../index.ts");
  let kostenstellen: typeof import("../../kostenstellen/index.ts");
  const actor = "test-user";
  const heute = "2026-03-31";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../index.ts");
    kostenstellen = await import("../../kostenstellen/index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04") {
    await leeren(sql)`truncate journal_lines, journal_entries, payslip_cancellations, payslips, payroll_runs, employees, cost_centers, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', ${kontenrahmen}, 'soll', 'gmbh')`;
    await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "LADEN", name: "Laden Mitte" });
  }
  beforeEach(() => firma("SKR03"));

  async function monat(month: number, festschreiben = true) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-0${month}-28` });
    if (!festschreiben) return;
    for (const { id } of await sql<{ id: string }[]>`select id from payslips where month = ${month} and locked_at is null`)
      await lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  }

  it("rechnet Beiträge und Kosten wie von Hand: Sätze 2026 nach § 241 SGB V, § 55 SGB XI, § 158 SGB VI, § 341 SGB III und § 249b SGB V", async () => {
    await lohn.saveEmployee(actor, null, MAX);
    await lohn.saveEmployee(actor, null, MIA);
    await monat(1);
    const { journal, abgleich, kostenstellen: namen } = await lohn.lohnjournalSeite(2026, 1);
    expect(journal.gruppen.map((g) => [g.kostenstelle, g.zeilen.map((z) => z.name)])).toEqual([
      ["LADEN", ["Beispiel, Max"]],
      ["", ["Aushilfe, Mia"]],
    ]);
    expect(namen).toEqual({ LADEN: "Laden Mitte" });
    // 4.000 €: Kranken 7,3 % + 1,45 % Zusatz = 350,00, Pflege 1,8 % = 72,00 mit einem Kind, Rente 9,3 % = 372,00, Arbeitslosen 1,3 % = 52,00,
    // für beide Seiten gleich. Umlagen: U1 1,6 % = 64,00, U2 0,44 % = 17,60, Insolvenzgeld 0,15 % = 6,00
    const max = journal.gruppen[0]!.zeilen[0]!.werte;
    expect(max).toMatchObject({ brutto: 4000_00, kv: 350_00, pv: 72_00, rv: 372_00, av: 52_00, agKv: 350_00, agPv: 72_00, agRv: 372_00, agAv: 52_00 });
    expect(max).toMatchObject({ umlagen: 87_60, pauschsteuer: 0, zuschuss: 0, kosten: 4933_60 });
    expect(max.netto).toBe(4000_00 - max.lohnsteuer - max.soli - 846_00);
    expect([max.nachNetto, max.auszahlung]).toEqual([0, max.netto]);
    // 520 €: Betrieb 13 % Kranken = 67,60 und 15 % Rente = 78,00, die Person 3,6 % = 18,72, Umlagen 4,16 + 1,14 + 0,78, Pauschsteuer 2 % = 10,40
    const mia = journal.gruppen[1]!.zeilen[0]!.werte;
    expect(mia).toMatchObject({ brutto: 520_00, lohnsteuer: 0, rv: 18_72, agKv: 67_60, agRv: 78_00, umlagen: 6_08, pauschsteuer: 10_40, kosten: 682_08 });
    expect(journal.summe).toMatchObject({ brutto: 4520_00, kosten: 4933_60 + 682_08 });
    // Verbindlichkeiten: an die Kassen 846 + 846 + 87,60 und 18,72 + 67,60 + 78,00 + 6,08 + 10,40
    expect(abgleich.map((a) => [a.konto, a.gebucht])).toEqual([
      ["1740", max.auszahlung + mia.auszahlung],
      ["1741", max.lohnsteuer + max.soli],
      ["1742", 1779_60 + 180_80],
    ]);
    expect(abgleich.every((a) => a.gebucht === a.abrechnungen)).toBe(true);
    // Die Kostenstelle steht auch an der Buchung, nur am Aufwand
    const zeilen = await sql<{ account: string; kost1: string | null }[]>`
      select l.account, l.kost1 from journal_lines l join journal_entries e on e.id = l.entry_id where e.description like '%Max Beispiel%' order by l.account`;
    expect(zeilen.map((z) => [z.account, z.kost1])).toEqual([
      ["1740", null],
      ["1741", null],
      ["1742", null],
      ["4120", "LADEN"],
      ["4130", "LADEN"],
    ]);
  });

  it("lässt festgeschriebene Monate bei der Kostenstelle, mit der sie gebucht sind", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...MAX, kostenstelle: "" });
    await monat(1);
    await monat(2);
    // Nachgetragen ab Februar: Die 4.000,00 € des Februars sind ohne Kostenstelle gebucht
    await lohn.saveEmployee(actor, id, MAX, { gueltigAb: "2026-02" });
    await monat(3);
    const gruppen = async (m: number | null) => (await lohn.lohnjournalSeite(2026, m)).journal.gruppen.map((g) => [g.kostenstelle, g.summe.brutto]);
    expect(await gruppen(2)).toEqual([["", 4000_00]]);
    expect(await gruppen(null)).toEqual([
      ["LADEN", 4000_00],
      ["", 8000_00],
    ]);
    const [gebucht] = await sql<{ n: number }[]>`select sum(debit)::int as n from journal_lines where kost1 = 'LADEN' and account = '4120'`;
    expect(gebucht!.n).toBe(4000_00);
  });

  it("stimmt auch mit Abschlag, Vorschuss, Zuschuss zur privaten Versicherung und pauschaler Steuer mit der Buchung überein, SKR04", async () => {
    await firma("SKR04");
    const id = await lohn.saveEmployee(actor, null, {
      ...{ ...MAX, monatsgehalt: 7000_00, krankenversicherung: "privat", krankenkasseBetriebsnummer: "15027365", beitragsgruppen: "0110" },
      ...{ pkvBasisbeitrag: 500_00, pkvBeitragKv: 600_00, pkvBeitragPv: 100_00 },
    });
    for (const [lohnart, betrag] of [
      ["abschlag", 300_00],
      ["vorschuss", 200_00],
      ["erholungsbeihilfe", 156_00],
    ] as const)
      await lohn.saveLohnangabe(actor, { employeeId: id, lohnart, von: "2026-01", betrag });
    await monat(1);
    await monat(2);
    const { journal, abgleich } = await lohn.lohnjournalSeite(2026, null);
    // Zuschuss: die Hälfte von 600 € und 100 € (§ 257 Abs. 2 SGB V, § 61 Abs. 2 SGB XI), unter dem Höchstbetrag
    expect(journal.gruppen[0]!.zeilen[0]).toMatchObject({ monate: [1, 2], werte: { zuschuss: 700_00 } });
    expect(journal.monate.map((m) => [m.monat, m.personen])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    // Erholungsbeihilfe mit 25 % und Soli 5,5 % darauf (§ 40 Abs. 2 Satz 1 Nr. 3 EStG): 39,00 und 2,14
    expect(journal.monate[0]!.werte.pauschsteuer).toBe(41_14);
    expect(abgleich.map((a) => a.konto)).toEqual(["3720", "3730", "3740"]);
    for (const a of abgleich) expect(a.gebucht).toBe(a.abrechnungen);
  });

  it("lässt Stornos weg, nennt Entwürfe und gibt PDF und CSV mit denselben Summen aus", async () => {
    const id = await lohn.saveEmployee(actor, null, MAX);
    await monat(1);
    await monat(2, false);
    const jahr = await lohn.lohnjournalSeite(2026, null);
    expect(jahr.entwuerfe).toEqual(["Max Beispiel (Februar 2026)"]);
    expect(jahr.journal.summe.brutto).toBe(4000_00);
    const csv = await lohn.lohnjournalDatei(2026, 1, "csv", heute);
    expect(csv).toMatchObject({ filename: "Lohnjournal-2026-01-Nordlicht-Software-GmbH.csv" });
    expect(csv.format === "csv" && csv.csv).toContain("4933,60");
    const pdf = await lohn.lohnjournalDatei(2026, null, "pdf", heute);
    expect(pdf.format === "pdf" && Buffer.from(pdf.pdf).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const [p] = await sql<{ id: string }[]>`select id from payslips where month = 1`;
    await lohn.stornieren(actor, { id: p!.id, grund: "Falsches Gehalt" }, heute);
    expect((await lohn.lohnjournalSeite(2026, 1)).journal.gruppen).toEqual([]);
    // Die Gegenbuchung nimmt auch die Kostenstelle zurück
    const [rest] = await sql<{ n: number }[]>`select coalesce(sum(debit - credit), 0)::int as n from journal_lines where kost1 = 'LADEN'`;
    expect(rest!.n).toBe(0);
    await expect(lohn.saveEmployee(actor, id, { ...MAX, kostenstelle: "FEHLT" })).rejects.toThrow("gibt es nicht");
  });
});
