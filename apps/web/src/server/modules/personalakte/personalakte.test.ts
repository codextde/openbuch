import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/*
 * Personalakte mit Postgres: ablegen, Papierkorb und endgültiges Löschen nach der Aufbewahrung, Protokoll der Zugriffe, ZIP und
 * was je Person fehlt. Alle Daten sind erfunden.
 */

const pdf = (text: string, filename = "scan.pdf") => ({ filename, bytes: new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`) });

const PERSON: EmployeeInput = {
  vorname: "Jörg",
  nachname: "Müller-Beispiel",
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
  eintritt: "2025-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
};

describe.skipIf(!testDatabaseUrl)("Personalakte (Postgres)", () => {
  let sql: postgres.Sql;
  let akte: typeof import("./index.ts");
  let lohn: typeof import("../lohn/index.ts");
  let storage: typeof import("../../storage.ts");
  const lena = "nutzer-lena";
  const heute = "2026-06-30";
  let joerg: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    akte = await import("./index.ts");
    lohn = await import("../lohn/index.ts");
    storage = await import("../../storage.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_personalakte, openbuch_personalakte_vermerke, openbuch_personalakte_zugriffe, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company, "user", audit_log cascade`;
    await sql`insert into "user" (id, name, email) values (${lena}, 'Lena Beispiel', 'lena@example.invalid')`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
    joerg = await lohn.saveEmployee(lena, null, PERSON);
  });

  const vertrag = (datei = pdf("Vertrag")) => akte.dokumentAblegen(lena, { employeeId: joerg, art: "arbeitsvertrag", zeit: "2024-12-10" }, datei);
  const zugriffe = async () =>
    (await sql`select gegenstand, art, user_id from openbuch_personalakte_zugriffe order by zugriff_at, gegenstand`).map((z) => ({ ...z }));
  const pruefung = (am: string, bis: string) => lohn.saveLohnbetrieb(lena, { pruefungAm: am, pruefungBis: bis });

  it("legt Dateien ab, prüft Zeit und Inhalt und nimmt dieselbe Datei nur einmal", async () => {
    const id = await vertrag();
    const stand = await akte.akteUebersicht({}, heute);
    expect(stand.dokumente).toHaveLength(1);
    expect(stand.dokumente[0]).toMatchObject({
      id,
      art: "arbeitsvertrag",
      dateiname: "Arb-Vertrag-1-Mueller-Beispiel_Joerg-12-2024.pdf",
      name: "Jörg Müller-Beispiel",
    });
    expect(stand.dokumente[0]!.frist).toEqual({ bis: null, grund: "Die Beschäftigung läuft noch." });
    await expect(vertrag(pdf("Vertrag", "kopie.pdf"))).rejects.toThrow("liegt schon in der Akte");
    await expect(akte.dokumentAblegen(lena, { employeeId: joerg, art: "arbeitszeit", zeit: "2026-01-05" }, pdf("Stunden"))).rejects.toThrow("Wähl den Monat");
    await expect(akte.dokumentAblegen(lena, { employeeId: joerg, art: "sonstiges", zeit: "2026-01-05" }, pdf("?"))).rejects.toThrow("Sag kurz, was es ist");
    await expect(vertrag({ filename: "x.pdf", bytes: new TextEncoder().encode("<html>") })).rejects.toThrow();
    expect((await akte.akteUebersicht({ suche: "müller vertrag" }, heute)).anzahl).toBe(1);
    expect((await akte.akteUebersicht({ art: "laufend" }, heute)).anzahl).toBe(0);
    expect((await akte.akteUebersicht({ art: "vertrag", zeit: "2024-12" }, heute)).anzahl).toBe(1);
  });

  it("schreibt jeden Blick und jeden Download ins Protokoll, bevor die Datei hinausgeht", async () => {
    const id = await vertrag();
    expect(await akte.dokumentOeffnen(lena, id, false)).toMatchObject({
      mimeType: "application/pdf",
      filename: "Arb-Vertrag-1-Mueller-Beispiel_Joerg-12-2024.pdf",
    });
    await akte.dokumentOeffnen(lena, id, true);
    expect(await akte.dokumentOeffnen(lena, crypto.randomUUID(), true)).toBeNull();
    expect(await zugriffe()).toEqual([
      { gegenstand: "Arbeitsvertrag 10.12.2024", art: "angesehen", user_id: lena },
      { gegenstand: "Arbeitsvertrag 10.12.2024", art: "heruntergeladen", user_id: lena },
    ]);
    expect((await akte.akteUebersicht({ person: joerg }, heute)).zugriffe.map((z) => [z.wer, z.art])).toEqual([
      ["Lena Beispiel", "heruntergeladen"],
      ["Lena Beispiel", "angesehen"],
    ]);
    // Ohne Eintrag gibt es keine Datei: Das Protokoll lässt sich nicht ändern und nicht leeren
    await expect(sql`delete from openbuch_personalakte_zugriffe`).rejects.toThrow();
    const [log] = await sql`select count(*)::int as n from audit_log where table_name = 'openbuch_personalakte_zugriffe'`;
    expect(log!.n).toBe(2);
  });

  it("löscht erst aus dem Papierkorb und vor Ablauf der Frist nur eine falsche Datei", async () => {
    const id = await vertrag();
    await expect(sql`delete from openbuch_personalakte where id = ${id}`).rejects.toThrow("Papierkorb");
    await expect(akte.endgueltigLoeschen(lena, { id }, heute)).rejects.toThrow("zuerst in den Papierkorb");
    await akte.inPapierkorb(lena, [id]);
    expect(await akte.akteUebersicht({}, heute)).toMatchObject({ anzahl: 0, imPapierkorb: 1 });
    await akte.wiederherstellen(lena, id);
    await akte.inPapierkorb(lena, [id]);
    const heuteEcht = new Date().toISOString().slice(0, 10);
    await expect(akte.endgueltigLoeschen(lena, { id }, heuteEcht)).rejects.toThrow("Nenn den Grund");
    // 30 Tage später ist es keine falsche Datei mehr
    const spaeter = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    await expect(akte.endgueltigLoeschen(lena, { id, grund: "falsche Person" }, spaeter)).rejects.toThrow("Die Beschäftigung läuft noch.");
    const [{ sha256 }] = (await sql`select sha256 from openbuch_personalakte`) as unknown as [{ sha256: string }];
    await akte.endgueltigLoeschen(lena, { id, grund: "falsche Person" }, heuteEcht);
    await expect(storage.loadFile(sha256)).rejects.toThrow();
    const [weg] = await sql`select old_value ->> 'papierkorb_grund' as grund from audit_log where table_name = 'openbuch_personalakte' and action = 'DELETE'`;
    expect(weg!.grund).toBe("falsche Person");
  });

  it("behält die längere Aufbewahrung, wenn sich Art oder Datum ändert, und ändert im Papierkorb nichts", async () => {
    const id = await vertrag();
    const alsAbmahnung = { id, art: "abmahnung", zeit: "2021-12-10", bezeichnung: "" } as const;
    const frist = async () => (await akte.akteUebersicht({}, heute)).dokumente[0]!.frist;
    const spaeter = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    // Als Abmahnung von 2021 wäre es längst zu löschen
    await akte.dokumentAendern(lena, alsAbmahnung);
    expect(await frist()).toMatchObject({ bis: null, grund: expect.stringContaining("Lag vorher als „Arbeitsvertrag") });
    await akte.inPapierkorb(lena, [id]);
    await expect(akte.endgueltigLoeschen(lena, { id, grund: "weg damit" }, spaeter)).rejects.toThrow("Die Beschäftigung läuft noch.");
    await expect(akte.dokumentAendern(lena, { ...alsAbmahnung, grund: "war falsch" })).rejects.toThrow("Im Papierkorb");
    await expect(sql`update openbuch_personalakte set zeit = '2020-01-01' where id = ${id}`).rejects.toThrow("Im Papierkorb");
    await akte.wiederherstellen(lena, id);
    // Auch an der Oberfläche vorbei fällt die Frist von vorher nicht weg
    await expect(sql`update openbuch_personalakte set fruehere_angaben = '[]' where id = ${id}`).rejects.toThrow("braucht einen Grund");
    await expect(sql`update openbuch_personalakte set art = 'zeugnis' where id = ${id}`).rejects.toThrow("braucht einen Grund");
    await akte.dokumentAendern(lena, { ...alsAbmahnung, zeit: "2021-12-11", grund: "war immer eine Abmahnung" });
    expect(await frist()).toMatchObject({ bis: "2024-12-31" });
    const [log] = await sql`select new_value ->> 'aenderung_grund' as grund from audit_log
      where table_name = 'openbuch_personalakte' and action = 'UPDATE' order by id desc limit 1`;
    expect(log!.grund).toBe("war immer eine Abmahnung");
  });

  it("schlägt nach Austritt, Betriebsprüfung und sechs Jahren das Löschen vor", async () => {
    const id = await vertrag();
    await sql`update employees set austritt = '2025-12-31' where id = ${joerg}`;
    const frist = async () => (await akte.akteUebersicht({}, heute)).dokumente[0]!.frist;
    expect((await frist()).grund).toContain("steht noch aus");
    await pruefung("2026-05-12", "2025-12");
    expect(await frist()).toEqual({ bis: "2031-12-31", grund: "Sechs Jahre wie das Lohnkonto (§ 41 Abs. 1 Satz 9 EStG)." });
    expect((await akte.akteUebersicht({}, "2031-12-31")).abgelaufen).toHaveLength(0);
    const danach = await akte.akteUebersicht({}, "2032-01-01");
    expect(danach.abgelaufen.map((d) => d.id)).toEqual([id]);
    // Nur ein Vorschlag: Das Dokument ist noch da, und Löschen geht dann ohne Grund
    await akte.inPapierkorb(lena, [id]);
    await akte.endgueltigLoeschen(lena, { id }, "2032-01-01");
    expect((await akte.akteUebersicht({}, "2032-01-01")).imPapierkorb).toBe(0);
  });

  it("nennt je Person, was fehlt, bis es da ist oder bewusst fehlt", async () => {
    const fehlend = async () => (await akte.akteUebersicht({}, heute)).personen[0]!.fehlend.map((f) => [f.art, f.vermerk?.notiz ?? null]);
    expect(await fehlend()).toEqual([
      ["arbeitsvertrag", null],
      ["personalbogen", null],
    ]);
    const id = await vertrag();
    await akte.fehltBewusst(lena, { employeeId: joerg, art: "personalbogen", notiz: "liegt beim Lohnbüro" });
    expect(await fehlend()).toEqual([["personalbogen", "liegt beim Lohnbüro"]]);
    const { personen } = await akte.akteUebersicht({}, heute);
    await akte.vermerkEntfernen(lena, personen[0]!.fehlend[0]!.vermerk!.id);
    await akte.inPapierkorb(lena, [id]);
    expect((await fehlend()).map(([art]) => art)).toEqual(["arbeitsvertrag", "personalbogen"]);
  });

  it("zeigt erzeugte Dokumente mit, packt alles in ein ZIP und behält die Person", async () => {
    await vertrag();
    const r = await lohn.abrechnen(lena, { year: 2026, month: 1, zahltag: "2026-01-28" });
    expect(r.fehler).toEqual([]);
    const [zeile] = await sql`select id from payslips`;
    await akte.abrechnungProtokollieren(lena, zeile!.id, false);
    expect(await zugriffe()).toEqual([]);
    await lohn.festschreiben(lena, { id: zeile!.id, gegengeprueft: true }, heute);
    const { dokumente } = await akte.akteUebersicht({}, heute);
    expect(dokumente.map((d) => [d.art, d.zeit, d.id === null])).toEqual([
      ["entgeltabrechnung", "2026-01", true],
      ["lohnkonto", "2026", true],
      ["arbeitsvertrag", "2024-12-10", false],
    ]);
    const zip = await akte.akteZip(lena, { schluessel: dokumente.map((d) => d.schluessel) }, heute);
    const text = Buffer.from(await new Response(zip.strom).arrayBuffer()).toString("latin1");
    for (const name of [
      "vertrag/Arb-Vertrag-1-Mueller-Beispiel_Joerg-12-2024.pdf",
      "person/Lohn-1-Mueller-Beispiel_Joerg-01-2026.pdf",
      "betrieb/Lohnkonto-1-Mueller-Beispiel_Joerg-2026.pdf",
    ])
      expect(text).toContain(name);
    expect((await zugriffe()).map((z) => z.gegenstand)).toEqual(["Arbeitsvertrag 10.12.2024", "Entgeltabrechnung Januar 2026", "Lohnkonto 2026"]);
    await expect(akte.akteZip(lena, { filter: { art: "zeugnis" } }, heute)).rejects.toThrow("keine Dokumente");
  });

  it("nennt mit mehreren Firmen in jeder Adresse die eigene, sonst öffnete sie die Akte der ersten", async () => {
    const { inFirma, setzeFirmen } = await import("../../firmen/kontext.ts");
    const id = await vertrag();
    const erste = { nr: 1, kennung: "erste", name: "Erste", farbe: null };
    setzeFirmen([erste, { ...erste, nr: 2, kennung: "zweite" }]);
    try {
      const { dokumente } = await inFirma(erste, () => akte.akteUebersicht({}, heute));
      expect(dokumente.map((d) => d.adresse)).toEqual([`/f/erste/api/personalakte/${id}`]);
    } finally {
      setzeFirmen(null);
    }
  });

  it("löscht niemanden, zu dem es Unterlagen gibt", async () => {
    await vertrag();
    expect((await lohn.mitarbeiterSeite(joerg))!.loeschbar).toBe(false);
    await expect(lohn.loescheMitarbeiter(lena, joerg)).rejects.toThrow();
  });

  it("setzt Vorlagen leer und mit den Angaben der Person", async () => {
    for (const { art } of akte.VORLAGEN) {
      const leer = await akte.vorlagePdf(lena, art, null, heute);
      expect(new TextDecoder().decode(leer!.pdf.subarray(0, 5))).toBe("%PDF-");
    }
    expect(await zugriffe()).toEqual([]);
    expect((await akte.vorlagePdf(lena, "kinder", joerg, heute))!.filename).toBe("Erklärung-zu-Kindern-Müller-Beispiel.pdf");
    expect((await zugriffe()).map((z) => z.gegenstand)).toEqual(["Vorlage Erklärung zu Kindern"]);
    expect(await akte.vorlagePdf(lena, "kinder", crypto.randomUUID(), heute)).toBeNull();
  });
});
