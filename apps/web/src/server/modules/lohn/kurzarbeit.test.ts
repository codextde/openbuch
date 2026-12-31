import { formatDecimal, schutzfrist } from "@haben/core";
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
  let sv: typeof import("../sv-meldungen/index.ts");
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
    sv = await import("../sv-meldungen/index.ts");
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate allocations, bank_transactions, bank_imports, bank_accounts, openbuch_kurzarbeit_antraege, openbuch_kurzarbeit_monate, openbuch_kurzarbeit, openbuch_erstattungsantraege, openbuch_lohnangaben, openbuch_abwesenheiten, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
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
    await bank.importStatement(actor, dkbCsv([["15.12.26", "Erstattung", "Oktober 2026", formatDecimal(betrag)]]), null);
    return (await sql`select id from bank_transactions where amount = ${betrag}`)[0]!.id as string;
  }
  async function abrechnenFuer(employeeId: string, month: number) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-28` });
    const [p] = await sql<{ id: string }[]>`select id from payslips where month = ${month} and employee_id = ${employeeId}`;
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, HEUTE);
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
    expect(datei.format === "csv" && datei.csv).toMatch(/K12345678[\s\S]*Werk, Tom, 12120485M123;88,00;0,00;88,00;3200,00;1600,00/);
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

  const krank = async (employeeId: string, von: string, bis: string) => (await lohn.saveAbwesenheit(actor, { employeeId, art: "krank", von, bis })).id!;
  const lena = { ...TOM, vorname: "Lena", steuerklasse: 1, kinderfreibetraege: 0, kinderUnter25: 0, kinderlosenzuschlag: true } as const;

  it("lässt nur den Lohn für nicht ausgefallene Stunden erstatten (§ 4 Abs. 3 EFZG)", async () => {
    const ids = await einrichten();
    const mia = await lohn.saveEmployee(actor, null, { ...TOM, vorname: "Mia", steuerId: "86095742719" });
    const [ganz, zwoelf] = [await krank(ids.employeeId, "2026-10-01", "2026-10-31"), await krank(mia, "2026-10-05", "2026-10-16")];
    for (const employeeId of [ids.employeeId, mia]) await lohn.saveKurzarbeitMonat(actor, { ...ids, employeeId, ...halb });
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    for (const { id } of await sql`select id from payslips`) await lohn.festschreiben(actor, { id: id as string, gegengeprueft: true }, HEUTE);
    const zeilen = (await lohn.erstattungenSeite(HEUTE)).zeilen;
    const von = (id: string) => zeilen.find((z) => z.abwesenheitId === id)!;
    expect([von(ganz).fortgezahlt, von(zwoelf).fortgezahlt]).toEqual([1600_00, 619_35]);
    // Auch von Hand nie mehr als gezahlt (§ 1 Abs. 1 AAG)
    const antrag = { abwesenheitId: ganz, monat: "2026-10", beantragtAm: "2026-11-02", regel: "ohne", satz: 70_00 } as const;
    await expect(lohn.vermerkeAntrag(actor, { ...antrag, fortgezahlt: 3200_00 }, HEUTE)).rejects.toThrow(/nur 1\.600,00.* laufender Lohn gezahlt/);
    await lohn.vermerkeAntrag(actor, { ...antrag, fortgezahlt: 1600_00 }, HEUTE);
  });

  it("schlägt beim Stundenlohn an kranken Tagen nur die nicht ausgefallenen Stunden vor", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...lena, stundenlohn: 25_00, monatsgehalt: 4350_00 });
    const kurzarbeitId = await lohn.saveKurzarbeit(actor, zeitraum);
    const id = await krank(employeeId, "2026-10-05", "2026-10-16");
    const offen = async () => (await lohn.ausfallDesMonats(2026, 10))[0]?.offen;
    expect(await offen()).toEqual([{ lohnart: "krankenlohn", stunden: 80_00, eingetragen: 0 }]);
    await lohn.saveKurzarbeitMonat(actor, { employeeId, kurzarbeitId, ...halb });
    expect(await offen()).toEqual([{ lohnart: "krankenlohn", stunden: 40_00, eingetragen: 0, kurzarbeit: true }]);
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "stunden", von: "2026-10", menge: 48_00 });
    // Die vollen 80 Stunden wären Lohn und Kurzarbeitergeld für dieselbe Zeit
    const zuViel = await lohn.saveLohnangabe(actor, { employeeId, lohnart: "krankenlohn", von: "2026-10", menge: 80_00 });
    expect(JSON.stringify((await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" })).fehler)).toMatch(/sind zusammen mehr als die 176,00/);
    await sql`delete from openbuch_lohnangaben where id = ${zuViel}`;
    await lohn.ausfallUebernehmen(actor, { employeeId, jahr: 2026, monat: 10 });
    expect(await offen()).toBeUndefined();
    expect(await slip(await abrechnen(10))).toMatchObject({ brutto: 2200_00, auszahlung: 2348_90, sv: { kurzarbeit: { soll: 4400_00 } } });
    const zeilen = (await lohn.erstattungenSeite(HEUTE)).zeilen;
    expect(zeilen.find((z) => z.abwesenheitId === id)!.fortgezahlt).toBe(1000_00);
  });

  it("rechnet den Zuschuss zum Mutterschaftsgeld ohne die Kürzung (§ 21 Abs. 2 Nr. 2 MuSchG)", async () => {
    const zuschuss = async (kurz: boolean, steuerId: string, stundenlohn?: number) => {
      const employeeId = await lohn.saveEmployee(actor, null, { ...lena, stundenlohn, monatsgehalt: 4000_00, steuerId });
      const angabe = (monat: string, menge: number) => lohn.saveLohnangabe(actor, { employeeId, lohnart: "stunden", von: monat, menge });
      if (stundenlohn) for (const m of ["09", "10", "11"]) await angabe(`2026-${m}`, kurz && m === "10" ? 88_00 : 176_00);
      if (kurz) {
        const [{ id }] = [...(await sql`select id from openbuch_kurzarbeit`), { id: null }] as [{ id: string | null }];
        await lohn.saveKurzarbeitMonat(actor, { employeeId, kurzarbeitId: id ?? (await lohn.saveKurzarbeit(actor, zeitraum)), ...halb });
      }
      for (const month of [9, 10, 11]) await abrechnenFuer(employeeId, month);
      const termin = "2027-01-15";
      await lohn.saveAbwesenheit(actor, { employeeId, art: "mutterschutz", ...schutzfrist({ termin })!, angaben: { termin } });
      const { zuschuesse } = (await lohn.abwesenheitenDerPerson(employeeId, HEUTE))!;
      return zuschuesse[0]!.jeTag;
    };
    expect([await zuschuss(false, "47291830467"), await zuschuss(true, "86095742719")]).toEqual([73_85, 73_85]);
    expect(await zuschuss(true, "65929970489", 25_00)).toBe(await zuschuss(false, "57549285017", 25_00));
  });

  it("bescheinigt den gezahlten Lohn und daneben den ohne Ausfall und das fiktive Entgelt", async () => {
    const ids = await einrichten();
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    await abrechnen(10);
    await lohn.saveEmployee(actor, ids.employeeId, { ...TOM, austritt: "2026-12-31" });
    const { monate } = (await lohn.arbeitsbescheinigungSeite(ids.employeeId, HEUTE))!;
    // § 151 Abs. 3 Nr. 1 SGB III: Fürs Arbeitslosengeld zählt der Lohn ohne den Ausfall; 80 % des Ausfalls sind 1.280 €
    expect(monate).toMatchObject([{ laufend: 1600_00, beitragspflichtig: 1600_00, kurzarbeit: { ohneAusfall: 3200_00, fiktiv: 1280_00 } }]);
    expect((await lohn.arbeitsbescheinigungPdf(ids.employeeId, HEUTE))!.pdf.length).toBeGreaterThan(1000);
    const id = await krank(ids.employeeId, "2026-11-02", "2026-12-31");
    const blatt = JSON.stringify(await lohn.krankheitSeite(id, HEUTE));
    for (const wert of ['"1600,00"', '"3200,00"', '"1280,00"']) expect(blatt).toContain(wert);
    expect(blatt).not.toContain('"2880,00"');
  });

  it("meldet der Rente das fiktive Entgelt mit, der Unfallversicherung nur den gezahlten Lohn, und Urlaub bleibt voll bezahlt", async () => {
    const angaben = { ...TOM, eintritt: "2026-10-01", austritt: "2026-12-31", urlaubstage: 300 };
    const ids = { employeeId: await lohn.saveEmployee(actor, null, angaben), kurzarbeitId: await lohn.saveKurzarbeit(actor, zeitraum) };
    await lohn.saveLohnbetrieb(actor, { uvBetriebsnummer: "37916971", uvUnternehmensnummer: "029573442933001", betriebsnummer: "13245768" });
    await lohn.saveTarifstelle(actor, { nummer: "1311", name: "", abJahr: 2026, bisJahr: null });
    await lohn.saveKurzarbeitMonat(actor, { ...ids, ...halb });
    for (const month of [10, 11, 12]) await abrechnenFuer(ids.employeeId, month);
    const wert = (m: { abschnitte: { felder: { name: string; wert: string }[] }[] }, name: string) =>
      m.abschnitte.flatMap((x) => x.felder).find((f) => f.name.startsWith(name))?.wert;
    // Oktober mit 1.600 € gezahlt und 1.280 € fiktiv (§ 163 Abs. 6 SGB VI), danach zweimal 3.200 €
    const abmeldung = (await sv.ausfuellliste(2026, 12, HEUTE)).meldungen.find((m) => m.grund === "30")!;
    expect(wert(abmeldung, "Beitragspflichtiges Bruttoarbeitsentgelt")).toBe("9280");
    expect((await sv.unfallversicherungSeite(2026, HEUTE)).nachweise.map((n) => wert(n, "Summe der beitragspflichtigen"))).toEqual(["8000"]);
    // Drei volle Gehälter durch 65 Arbeitstage (§ 11 Abs. 1 Satz 3 BUrlG)
    expect((await lohn.abwesenheitenDerPerson(ids.employeeId, HEUTE))!.abgeltung).toMatchObject({ jeTag: 147_69 });
  });

  it("zahlt für Feiertage in der Kurzarbeit auf Wunsch nur so viel wie das Kurzarbeitergeld", async () => {
    // Dezember 2026: der 25. ist ein Freitag
    const { employeeId, kurzarbeitId } = await einrichten();
    const monat = { employeeId, kurzarbeitId, monat: "2026-12", sollStunden: 184_00, ausfall: 80_00 };
    await expect(lohn.saveKurzarbeitMonat(actor, { ...monat, feiertag: 16_00 })).rejects.toThrow(/8,00 Stunden, nicht 16,00/);
    const ohneZeit = await lohn.saveEmployee(actor, null, { ...TOM, vorname: "Ole", steuerId: "57549285017", arbeitszeit: [0, 0, 0, 0, 0, 0, 0] });
    await expect(lohn.saveKurzarbeitMonat(actor, { ...monat, employeeId: ohneZeit, feiertag: 8_00 })).rejects.toThrow(/zuerst die Arbeitszeit/);
    await lohn.saveKurzarbeitMonat(actor, { ...monat, feiertag: 8_00 });
    const [k] = (await lohn.kurzarbeitSeite("2026-12", HEUTE)).monate;
    expect(k!.personen[0]).toMatchObject({
      stunden: { soll: 184_00, voll: 8_00, feiertag: 8_00 },
      ergebnis: { ausfall: 80_00, feiertag: 8_00, soll: 3200_00 },
    });
    // Ist-Entgelt mit dem vollen Lohn für den Feiertag: 104 von 184 Stunden
    expect(k!.personen[0]!.ergebnis!.ist).toBe(Math.round((3200_00 * 96) / 184) + Math.round((3200_00 * 8) / 184));
  });

  it("rechnet Kurzarbeit im Monat des Eintritts mit den Stunden ab diesem Tag", async () => {
    const kurzarbeitId = await lohn.saveKurzarbeit(actor, zeitraum);
    const stundenlohn = await lohn.saveEmployee(actor, null, { ...TOM, eintritt: "2026-10-19", monatsgehalt: 3466_67, stundenlohn: 20_00 });
    const [k] = (await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate;
    // 19. bis 31. Oktober: zehn Arbeitstage
    expect(k!.personen[0]!.stunden.soll).toBe(80_00);
    await lohn.saveLohnangabe(actor, { employeeId: stundenlohn, lohnart: "stunden", von: "2026-10", menge: 40_00 });
    await lohn.saveKurzarbeitMonat(actor, { employeeId: stundenlohn, kurzarbeitId, monat: "2026-10", sollStunden: 80_00, ausfall: 40_00 });
    const [mit] = (await lohn.kurzarbeitSeite("2026-10", HEUTE)).monate;
    // 176 Stunden zu 20 €; gezahlt 800 €, dazu 96 Stunden vor dem Eintritt
    expect(mit!.personen[0]!.ergebnis).toMatchObject({ soll: 3520_00, ist: 2720_00, fehlt: 800_00 });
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
    // Auch die Rückkehr zum vollen Lohn ist kein Sprung
    await lohn.saveKurzarbeit(actor, { ...zeitraum, id: ids.kurzarbeitId });
    await abrechnenFuer(ids.employeeId, 10);
    await lohn.abrechnen(actor, { year: 2026, month: 11, zahltag: "2026-11-28" });
    expect((await lohn.monatspruefung(2026, 11)).some((p) => /Brutto .* statt/.test(p.text))).toBe(false);
  });
});
