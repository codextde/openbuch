import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/*
 * Ausfüllliste für das SV-Meldeportal mit Postgres (docs/lohn-sv.md): Beitragsnachweise aus festgeschriebenen
 * Abrechnungen, Meldungen, Vermerk „im Portal abgegeben“ mit Protokoll (nur anhängbar, Audit), Rücknahme, Erkennen
 * späterer Änderungen und die Fristen.
 */

const ANGESTELLT: EmployeeInput = {
  vorname: "Max",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1980-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: null,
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
  eintritt: "2026-10-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

const MINIJOB: EmployeeInput = {
  ...ANGESTELLT,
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
  svNummer: "12120480m131",
};

const PDF = new TextEncoder().encode("%PDF-1.4\n% Protokoll SV-Meldeportal\n%%EOF\n");

describe.skipIf(!testDatabaseUrl)("SV-Meldeportal (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let sv: typeof import("./index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let dateien: typeof import("../../db/file-in-use.ts");
  let db: typeof import("../../db/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-27";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../lohn/index.ts");
    sv = await import("./index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    dateien = await import("../../db/file-in-use.ts");
    db = await import("../../db/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_uv_tarifstellen, openbuch_sv_verzichte, sv_portal_filings, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  /** Beide abrechnen und festschreiben; gibt die ids der Mitarbeiter zurück */
  async function oktoberFestgeschrieben() {
    const angestellt = await lohn.saveEmployee(actor, null, ANGESTELLT);
    const minijob = await lohn.saveEmployee(actor, null, MINIJOB);
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    const payslips = await sql<{ id: string; employee_id: string }[]>`select id, employee_id from payslips`;
    for (const p of payslips) await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, heute);
    return { angestellt, minijob, payslips };
  }

  const tk = "beitragsnachweis:2026-10:15027365";

  it("baut je Einzugsstelle den Beitragsnachweis aus den festgeschriebenen Abrechnungen und die Anmeldungen des Monats", async () => {
    await oktoberFestgeschrieben();
    const liste = await sv.ausfuellliste(2026, 10, heute);
    expect(liste.beitragsnachweise.map((b) => b.gegenstand).sort()).toEqual(["beitragsnachweis:2026-10:15027365", "beitragsnachweis:2026-10:98000006"]);
    const summen = await sql<{ summe: number }[]>`select sum(sv_arbeitnehmer + sv_arbeitgeber)::int as summe from payslips`;
    expect(liste.beitragsnachweise.reduce((s, b) => s + b.summe, 0)).toBe(summen[0]!.summe);
    expect(liste.beitragsnachweise.every((b) => b.hinweise.length === 0 && !b.stand.abgegeben)).toBe(true);
    expect(liste.meldungen.map((m) => `${m.art} ${m.titel}`)).toEqual([
      "anmeldung Anmeldung Max Beispiel (Beginn 01.10.2026)",
      "sofortmeldung Sofortmeldung Max Beispiel (Beginn 01.10.2026)",
      "anmeldung Anmeldung Mia Aushilfe (Beginn 01.10.2026)",
      "sofortmeldung Sofortmeldung Mia Aushilfe (Beginn 01.10.2026)",
    ]);
    // Anmeldung mit dem Zahltag der ersten Abrechnung, vor Ablauf der sechs Wochen
    expect(liste.meldungen[0]!.frist).toBe("2026-10-28");
  });

  it("nennt voraussichtliche Beiträge mit ihrer Grundlage, solange nicht festgeschrieben ist, und zieht den Rest im nächsten Monat nach", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLT);
    const oktober = async () => (await sv.ausfuellliste(2026, 10, heute)).beitragsnachweise[0]!;
    const geschaetzt = await oktober();
    expect(geschaetzt).toMatchObject({ geschaetzt: true, unterschied: 0, personen: ["Max Beispiel"] });
    expect(geschaetzt.hinweise[0]).toContain("Max Beispiel aus den Lohndaten");
    await sv.vermerken(actor, { gegenstand: tk, datum: heute }, heute);
    // Der Lohn wird höher als geschätzt
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    expect((await oktober()).hinweise[0]).toContain("aus dem Entwurf");
    const [p] = await sql<{ id: string }[]>`select id from payslips where employee_id = ${id}`;
    await lohn.entwurfNeuBerechnen(actor, { id: p!.id, entgelt: 4300_00 });
    // Solange der Oktober nicht festgeschrieben ist, steht der Unterschied nicht fest
    expect((await sv.ausfuellliste(2026, 11, heute)).beitragsnachweise[0]!.unterschied).toBe(0);
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, heute);
    const jetzt = await oktober();
    expect(jetzt.stand).toMatchObject({ abgegeben: true, geaendert: true });
    const november = (await sv.ausfuellliste(2026, 11, heute)).beitragsnachweise[0]!;
    expect(november.unterschied).toBe(jetzt.summe - geschaetzt.summe);
    expect(november.unterschied).toBeGreaterThan(0);
    expect(november.summe).toBe(geschaetzt.summe + november.unterschied);
  });

  it("nennt Beschäftigte, deren Beiträge sich nicht schätzen lassen, statt sie still wegzulassen", async () => {
    await lohn.saveEmployee(actor, null, { ...ANGESTELLT, personengruppe: "102", beitragsgruppen: "1111" });
    const [b] = (await sv.ausfuellliste(2026, 10, heute)).beitragsnachweise;
    expect(b!.summe).toBe(0);
    expect(b!.hinweise[0]).toContain("Ohne festgeschriebene Abrechnung nicht enthalten: Max Beispiel");
  });

  it("lässt Monate weg, die ruhen oder extern abgerechnet werden, und meldet nicht, was der andere meldet", async () => {
    const angestellt = await lohn.saveEmployee(actor, null, ANGESTELLT);
    const minijob = await lohn.saveEmployee(actor, null, MINIJOB);
    await lohn.saveLohnVermerke(actor, angestellt, [{ von: "2026-10", bis: "2026-11", grund: "extern" }]);
    await lohn.saveLohnVermerke(actor, minijob, [{ von: "2026-11", bis: null, grund: "ruhend" }]);
    const oktober = await sv.ausfuellliste(2026, 10, heute);
    expect(oktober.beitragsnachweise.map((b) => b.gegenstand)).toEqual(["beitragsnachweis:2026-10:98000006"]);
    // Die Anmeldung der Extern-Abgerechneten kam vom anderen Programm
    expect(oktober.meldungen.filter((m) => m.art === "anmeldung").map((m) => m.titel)).toEqual(["Anmeldung Mia Aushilfe (Beginn 01.10.2026)"]);
    expect((await sv.ausfuellliste(2026, 11, heute)).beitragsnachweise).toEqual([]);
    // 2027 ruht der Minijob das ganze Jahr
    expect((await sv.ausfuellliste(2027, 12, heute)).meldungen.map((m) => m.titel)).toEqual(["Jahresmeldung 2027 Max Beispiel"]);
  });

  it("legt nach einem Kassenwechsel keinen leeren Beitragsnachweis für die neue Kasse in abgerechneten Monaten an", async () => {
    // Die Abrechnung hält die Kasse fest, mit der sie gerechnet ist; die Stammdaten zeigen schon die neue Kasse
    const { angestellt } = await oktoberFestgeschrieben();
    await lohn.saveEmployee(actor, angestellt, { ...ANGESTELLT, krankenkasse: "AOK Bremen/Bremerhaven", krankenkasseBetriebsnummer: "20012084" });
    const liste = await sv.ausfuellliste(2026, 10, heute);
    expect(liste.beitragsnachweise.map((b) => b.gegenstand).sort()).toEqual([tk, "beitragsnachweis:2026-10:98000006"]);
    const ids = (await fristen.listFristen(heute)).map((f) => f.id);
    expect(ids).not.toContain("svbn-2026-10-20012084");
  });

  it("vermerkt die Abgabe mit Protokoll, nur anhängbar und im Audit-Log; Werte und Titel bildet der Server", async () => {
    await oktoberFestgeschrieben();
    const id = await sv.vermerken(actor, { gegenstand: tk, datum: "2026-10-24", notiz: "Ticket 123" }, heute, {
      bytes: PDF,
      filename: "../proto\u202ekoll.pdf",
    });
    const [v] = await sql`select titel, art, datum::text, protokoll_dateiname, protokoll_sha256, werte from sv_portal_filings where id = ${id}`;
    expect(v).toMatchObject({
      titel: "Beitragsnachweis Oktober 2026 · Techniker Krankenkasse",
      art: "beitragsnachweis",
      datum: "2026-10-24",
      protokoll_dateiname: "protokoll.pdf",
    });
    expect((v!.werte as { name: string }[]).some((w) => w.name === "Gesamtsumme")).toBe(true);
    const liste = await sv.ausfuellliste(2026, 10, heute);
    expect(liste.beitragsnachweise.find((b) => b.gegenstand === tk)!.stand).toMatchObject({ abgegeben: true, geaendert: false });
    expect(Buffer.from((await sv.loadProtokoll(id))!.bytes).toString()).toBe(Buffer.from(PDF).toString());
    expect(await db.db.transaction((tx) => dateien.fileInUse(tx, v!.protokoll_sha256 as string))).toBe(true);
    const audit = await sql`select action from audit_log where table_name = 'sv_portal_filings' and row_id = ${id}`;
    expect(audit.map((a) => a.action)).toEqual(["INSERT"]);
    await expect(sql`update sv_portal_filings set datum = '2026-10-25' where id = ${id}`).rejects.toThrow();
    await expect(sql`delete from sv_portal_filings where id = ${id}`).rejects.toThrow();
  });

  it("lehnt unbekannte Gegenstände, Abgaben in der Zukunft und fremde Dateitypen ab", async () => {
    await oktoberFestgeschrieben();
    await expect(sv.vermerken(actor, { gegenstand: "beitragsnachweis:2026-10:99999999", datum: heute }, heute)).rejects.toThrow("gibt es in der Liste nicht");
    await expect(sv.vermerken(actor, { gegenstand: tk, datum: "2026-10-28" }, heute)).rejects.toThrow("Zukunft");
    await expect(sv.vermerken(actor, { gegenstand: tk, datum: heute }, heute, { bytes: new TextEncoder().encode("hallo"), filename: "a.txt" })).rejects.toThrow(
      "PDF, PNG oder JPEG",
    );
  });

  it("erkennt eine Änderung nach dem Vermerk (Storno) und nimmt Vermerke nur einmal zurück", async () => {
    const { angestellt, payslips } = await oktoberFestgeschrieben();
    const id = await sv.vermerken(actor, { gegenstand: tk, datum: heute }, heute);
    await lohn.stornieren(actor, { id: payslips.find((p) => p.employee_id === angestellt)!.id, grund: "Gehalt falsch" }, heute);
    const nachweis = async () => (await sv.ausfuellliste(2026, 10, heute)).beitragsnachweise.find((b) => b.gegenstand === tk)!;
    // Bis zur neuen Abrechnung gelten die voraussichtlichen Beiträge aus den Lohndaten
    expect(await nachweis()).toMatchObject({ geschaetzt: true, stand: { abgegeben: true, geaendert: false } });
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    const [neu] = await sql<{ id: string }[]>`select id from payslips where employee_id = ${angestellt} and locked_at is null`;
    await lohn.entwurfNeuBerechnen(actor, { id: neu!.id, entgelt: 4100_00 });
    expect((await nachweis()).stand).toMatchObject({ abgegeben: true, geaendert: true });
    await sv.zuruecknehmen(actor, { id, grund: "versehentlich" }, heute);
    const stand = (await sv.ausfuellliste(2026, 10, heute)).beitragsnachweise.find((b) => b.gegenstand === tk)!.stand;
    expect(stand).toMatchObject({ abgegeben: false, zurueckgenommen: [{ grund: "versehentlich", abgegebenAm: heute }] });
    await expect(sv.zuruecknehmen(actor, { id, grund: "noch mal" }, heute)).rejects.toThrow("schon zurückgenommen");
    // Die Datenbank lässt weder eine Rücknahme einer Rücknahme noch eine zu einem anderen Gegenstand zu
    const [r] = await sql<{ id: string }[]>`select id from sv_portal_filings where revokes_id = ${id}`;
    await expect(
      sql`insert into sv_portal_filings (gegenstand, art, titel, datum, werte, revokes_id) values (${tk}, 'beitragsnachweis', 'x', ${heute}, '[]', ${r!.id})`,
    ).rejects.toThrow();
  });

  it("nennt in den Fristen Namen und Anlass nur mit dem Recht auf Lohn", async () => {
    await oktoberFestgeschrieben();
    const { mitSicht } = await import("../../rechte/sicht.ts");
    const texte = (fristenListe: { titel: string; detail: string }[]) => fristenListe.map((f) => `${f.titel} ${f.detail}`).join("\n");
    expect(texte(await sv.svFristen(heute))).toMatch(new RegExp(ANGESTELLT.nachname));
    const ohneLohn = texte(
      await mitSicht(
        (was) => was !== "lohn",
        () => sv.svFristen(heute),
      ),
    );
    expect(ohneLohn).toContain("Meldung zur Sozialversicherung");
    expect(ohneLohn).not.toMatch(new RegExp(`${ANGESTELLT.nachname}|${MINIJOB.nachname}`));
  });

  it("führt Beitragsnachweise und Meldungen als Fristen, erledigt mit dem Vermerk", async () => {
    await oktoberFestgeschrieben();
    await sv.vermerken(actor, { gegenstand: tk, datum: heute }, heute);
    const liste = await fristen.listFristen(heute);
    const sv_ = liste.filter((f) => f.art === "sv");
    // Oktober 2026: fünftletzter Bankarbeitstag Montag, 26.; übermitteln bis Sonntag, 25.
    expect(sv_.find((f) => f.id === "svbn-2026-10-15027365")).toMatchObject({
      datum: "2026-10-25",
      status: "erledigt",
      link: "/sv-meldeportal?jahr=2026&monat=10",
    });
    expect(sv_.find((f) => f.id === "svbn-2026-10-98000006")).toMatchObject({ datum: "2026-10-25", status: "offen" });
    expect(sv_.find((f) => f.titel === "Anmeldung Mia Aushilfe (Beginn 01.10.2026)")).toMatchObject({ datum: "2026-10-28", status: "offen" });
    // Jahresmeldung 2026 mit Frist am 15. Februar, keine Frist für die Sofortmeldung
    expect(sv_.find((f) => f.titel === "Jahresmeldung 2026 Max Beispiel")).toMatchObject({ datum: "2027-02-15" });
    expect(sv_.some((f) => f.titel.startsWith("Sofortmeldung"))).toBe(false);
  });

  it("macht aus einer Elternzeit Meldungen, erledigt sie mit „nicht nötig“ und zeigt alles als Aufgabe des Monats", async () => {
    const { angestellt } = await oktoberFestgeschrieben();
    const elternzeit = { employeeId: angestellt, art: "elternzeit" as const, von: "2026-11-01", bis: null };
    await expect(sv.saveAnlass(actor, { ...elternzeit, von: "2020-01-01" })).rejects.toThrow("außerhalb der Beschäftigung");
    const id = await sv.saveAnlass(actor, elternzeit);
    await expect(sv.saveAnlass(actor, { ...elternzeit, von: "2026-12-01" })).rejects.toThrow("schon eingetragen");
    const november = async () => (await sv.ausfuellliste(2026, 11, heute)).aufgaben.filter((a) => a.gegenstand.includes(angestellt));
    // Erster voller Monat ohne Lohn ist der November, die Unterbrechung ist zwei Wochen danach fällig
    expect(await november()).toMatchObject([
      { gegenstand: `elternzeit:${angestellt}:17:2026-11-01`, abgegeben: false, verzicht: false },
      { gegenstand: `unterbrechung:${angestellt}:2026-11-01`, frist: "2026-12-14", abgegeben: false },
    ]);

    await sv.verzichten(actor, { gegenstand: `unterbrechung:${angestellt}:2026-11-01`, grund: "Meldet das Lohnbüro" }, heute);
    expect((await november())[1]).toMatchObject({ verzicht: true });
    const frist = async () => (await sv.svFristen(heute, "2026-12-31")).find((f) => f.id === `sv-unterbrechung:${angestellt}:2026-11-01`);
    expect(await frist()).toMatchObject({ erledigt: true });
    const [v] = await sql<{ id: string }[]>`select id from openbuch_sv_verzichte`;
    await expect(sql`update openbuch_sv_verzichte set grund = 'anders'`).rejects.toThrow();
    await sv.verzichtZuruecknehmen(actor, v!.id, heute);
    expect(await frist()).toMatchObject({ erledigt: false });

    await sv.loescheAnlass(actor, id);
    expect(await november()).toEqual([]);

    // Ein Anlass im nächsten Jahr steht schon auf der Seite und lässt sich dort genauso erledigen
    await sv.saveAnlass(actor, { ...elternzeit, von: "2027-03-01" });
    await sv.verzichten(actor, { gegenstand: `unterbrechung:${angestellt}:2027-03-01`, grund: "Meldet das Lohnbüro" }, heute);
    expect((await sv.ausfuellliste(2027, 3, heute)).aufgaben.find((a) => a.gegenstand === `unterbrechung:${angestellt}:2027-03-01`)).toMatchObject({
      verzicht: true,
    });
  });

  it("nennt in der UV-Jahresmeldung die Stunden aus der Arbeitszeit ohne Feiertage", async () => {
    const { angestellt } = await oktoberFestgeschrieben();
    await lohn.saveLohnbetrieb(actor, { uvBetriebsnummer: "15250094", uvUnternehmensnummer: "123456789012345" });
    await lohn.saveTarifstelle(actor, { nummer: "900", abJahr: 2026 });
    const uv = async () => (await sv.ausfuellliste(2026, 12, heute)).meldungen.find((m) => m.gegenstand === `uv:${angestellt}:2026`)!;
    const wert = async (name: string) => (await uv()).abschnitte.flatMap((a) => a.felder).find((f) => f.name === name);
    expect(await wert("Arbeitsstunden")).toMatchObject({ fehlt: true });
    await sql`update openbuch_mitarbeiter_versionen set werte = werte || '{"arbeitszeit": [800, 800, 800, 800, 800, 0, 0]}'::jsonb where employee_id = ${angestellt}`;
    // Oktober 2026: 22 Wochentage, der Reformationstag ist ein Samstag
    expect((await wert("Arbeitsstunden"))!.wert).toBe("176");
  });

  it("führt den Lohnnachweis des Betriebs mit Frist, Vermerk und Zuordnung zu Gefahrtarifstellen", async () => {
    const { angestellt } = await oktoberFestgeschrieben();
    await lohn.saveLohnbetrieb(actor, { betriebsnummer: "13245768", uvBetriebsnummer: "37916971", uvUnternehmensnummer: "029573442933001" });
    await sql`update openbuch_mitarbeiter_versionen set werte = werte || '{"arbeitszeit": [800, 800, 800, 800, 800, 0, 0]}'::jsonb`;
    await sql`update employees set eintritt = '2026-10-01', austritt = '2026-10-31'`;
    const seite = () => sv.unfallversicherungSeite(2026, heute);
    const werte = async (titel: string) => (await seite()).nachweise[0]!.abschnitte.find((a) => a.titel.startsWith(titel))!.felder.map((f) => f.wert);
    expect((await seite()).nachweise[0]).toMatchObject({ grund: "UV01", frist: "2027-02-16", vollstaendig: false });

    await lohn.saveTarifstelle(actor, { nummer: "1900", name: "Verwaltung", abJahr: 2026 });
    const eine = await werte("Gefahrtarifstelle 1900");
    expect(Number(eine[1])).toBeGreaterThan(0);

    await lohn.saveTarifstelle(actor, { nummer: "1311", name: "Medientechnik", abJahr: 2026 });
    await expect(lohn.saveTarifstelle(actor, { nummer: "1311", abJahr: 2027 })).rejects.toThrow("gibt es in diesem Zeitraum schon");
    // Zwei Tarifstellen: Ohne Zuordnung steht keine Summe da
    expect((await werte("Gefahrtarifstelle 1311"))[1]).toBe("");
    const { tarifstellen, mitarbeiter } = await seite();
    const id = (nummer: string) => tarifstellen.find((t) => t.nummer === nummer)!.id;
    await expect(lohn.saveZuordnung(actor, { employeeId: angestellt, ab: "2026-01", anteile: [{ tarifstelle: id("1311"), anteil: 9_000 }] })).rejects.toThrow(
      "zusammen nicht 100 %",
    );
    for (const m of mitarbeiter) {
      const anteile = m.id === angestellt ? [5_000, 5_000] : [0, 10_000];
      await lohn.saveZuordnung(actor, {
        employeeId: m.id,
        ab: "2026-01",
        anteile: [
          { tarifstelle: id("1311"), anteil: anteile[0]! },
          { tarifstelle: id("1900"), anteil: anteile[1]! },
        ].filter((a) => a.anteil > 0),
      });
    }
    const [technik, buero] = [await werte("Gefahrtarifstelle 1311"), await werte("Gefahrtarifstelle 1900")];
    expect(Math.abs(Number(technik[1]) + Number(buero[1]) - Number(eine[1]))).toBeLessThanOrEqual(1);
    await expect(lohn.loescheTarifstelle(actor, id("1311"))).rejects.toThrow("Personen zugeordnet");

    // Aufgezeichnete Stunden gehen vor; nach der Abgabe fällt eine Änderung auf
    const { gegenstand } = (await seite()).nachweise[0]!;
    await sv.vermerken(actor, { gegenstand, datum: heute }, heute);
    expect((await seite()).nachweise[0]!.stand).toMatchObject({ abgegeben: true, geaendert: false });
    await lohn.saveUvStunden(actor, { employeeId: angestellt, jahr: 2026, stunden: 150 });
    expect((await seite()).nachweise[0]!.stand).toMatchObject({ abgegeben: true, geaendert: true });
    expect((await seite()).mitarbeiter.find((m) => m.id === angestellt)!.teile.map((t) => t.stunden)).toEqual([75, 75]);
    expect((await sv.svFristen(heute, "2027-12-31")).find((f) => f.id === `sv-${gegenstand}`)).toMatchObject({ datum: "2027-02-16", erledigt: true });

    const pdf = await sv.lohnnachweisDatei(2026, "csv", heute);
    expect(pdf).toMatchObject({ filename: expect.stringContaining("Lohnnachweis-2026") });
    expect(await sv.lohnnachweisDatei(2024, "csv", heute)).toBeNull();
  });

  it("hält eine Änderung der Betriebsdaten nach der Abgabe fest", async () => {
    await oktoberFestgeschrieben();
    await sv.vermerken(actor, { gegenstand: "betriebsdaten", datum: heute }, heute);
    const stand = async () => (await sv.ausfuellliste(2026, 10, heute)).betriebsdaten.stand;
    expect(await stand()).toMatchObject({ abgegeben: true, geaendert: false });
    await lohn.saveLohnbetrieb(actor, { ansprechpartner: "Erika Muster" });
    expect(await stand()).toMatchObject({ abgegeben: true, geaendert: true });
  });

  it("meldet den Gesellschafter-Geschäftsführer ohne SV-Pflicht nicht", async () => {
    await lohn.saveEmployee(actor, null, { ...ANGESTELLT, art: "ggf", statusfeststellung: "versicherungsfrei" });
    const liste = await sv.ausfuellliste(2026, 10, heute);
    expect(liste.beitragsnachweise).toEqual([]);
    expect(liste.meldungen).toEqual([]);
    expect(liste.ohneSv).toEqual(["Max Beispiel"]);
    expect((await fristen.listFristen(heute)).filter((f) => f.art === "sv")).toEqual([]);
  });
});
