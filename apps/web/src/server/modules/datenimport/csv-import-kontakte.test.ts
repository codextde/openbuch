import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Kontaktimport mit allen Angaben, Aktualisieren und fehlende Einheiten (docs/csv-import.md). Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("CSV-Import: Kontakte ganz und Einheiten (Postgres)", () => {
  let sql: postgres.Sql;
  let csv: typeof import("./index.ts");
  let s: typeof import("../stammdaten/index.ts");
  const actor = "test-user";
  const bytes = (...zeilen: string[]) => new TextEncoder().encode(`${zeilen.join("\n")}\n`);
  const options = (kind: "kontakte" | "artikel", extra: Record<string, unknown> = {}) => csv.csvImportOptionsSchema.parse({ kind, ...extra });
  const AKTUALISIEREN = { existingContacts: "aktualisieren" };
  const IBAN = { a: "DE89370400440532013000", b: "DE02120300000000202051" };

  beforeAll(async () => {
    sql = await setupTestDb();
    csv = await import("./index.ts");
    s = await import("../stammdaten/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_notes, contact_persons, contact_tags, tags, contact_versions, contacts, articles, units, company cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland) values (1, 'Testfirma', 'ist', 'SKR03', 'BY')`;
  });

  const kontakt = async (name: string) => {
    const [row] = await sql`select id from contacts where name = ${name}`;
    const id = row!.id as string;
    return { ...(await s.getContact(id))!.contact, personen: await s.listContactPersons(id), notizen: (await s.listContactNotes(id)).map((n) => n.text) };
  };

  const VOLL = [
    "Kundennummer;Firma;Straße;PLZ;Ort;E-Mail;Telefon;Mobiltelefon;IBAN;BIC;Bank;Zahlungsziel in Tagen;Lieferanschrift: Straße;Lieferanschrift: PLZ;Lieferanschrift: Ort;Notiz;Ansprechpartner: Anrede;Ansprechpartner: Vorname;Ansprechpartner: Nachname;Ansprechpartner: E-Mail",
    `1;Nordwerk GmbH;Weg 1;20457;Hamburg;info@nordwerk.example;040 1;0171 2;${IBAN.a};COBADEFFXXX;Hausbank;30;Kai 2;21107;Hamburg;Mag Tee;Frau;Anna;Berg;berg@nordwerk.example`,
    "1;Nordwerk GmbH;;;;;;;;;;;;;;;Herr;Bodo;Kern;",
  ];

  it("übernimmt Kontaktwege, Bank, Lieferanschrift, Notiz und mehrere Ansprechpartner in einem Kontakt", async () => {
    const vorschau = await csv.previewCsvImport(bytes(...VOLL), options("kontakte"));
    expect(vorschau.counts).toEqual({ neu: 1, dublette: 0, fehler: 0 });
    expect(vorschau.rows.map((r) => [r.lines, r.message])).toEqual([[[2, 3], "2 Ansprechpartner"]]);
    expect(await csv.runCsvImport(actor, bytes(...VOLL), options("kontakte"))).toEqual({ created: 1, duplicates: 0, failed: 0 });
    const k = await kontakt("Nordwerk GmbH");
    expect(k.kommunikation).toEqual([
      { art: "email", zweck: "allgemein", wert: "info@nordwerk.example" },
      { art: "telefon", zweck: "arbeit", wert: "040 1" },
      { art: "telefon", zweck: "mobil", wert: "0171 2" },
    ]);
    expect(k).toMatchObject({
      iban: IBAN.a,
      paymentTermDays: 30,
      bankverbindungen: [{ iban: IBAN.a, bic: "COBADEFFXXX", bezeichnung: "Hausbank", bevorzugt: true }],
      lieferanschriften: [{ name: "Nordwerk GmbH", strasse: "Kai 2", plz: "21107", ort: "Hamburg", land: "DE", vorgabe: false }],
      notizen: ["Mag Tee"],
    });
    expect(k.personen.map((p) => [p.name, p.person?.anrede, p.email])).toEqual([
      ["Anna Berg", "Frau", "berg@nordwerk.example"],
      ["Bodo Kern", "Herr", ""],
    ]);
  });

  it("aktualisiert mit den gefüllten Zellen, zeigt vorher und nachher und leert nichts", async () => {
    await csv.runCsvImport(actor, bytes(...VOLL), options("kontakte"));
    const neu = bytes(
      "Kundennummer;Firma;Ort;Straße;E-Mail;IBAN;Tags;Ansprechpartner: Nachname;Ansprechpartner: Vorname;Ansprechpartner: Telefon",
      `1;Nordwerk GmbH;Kiel;;neu@nordwerk.example;${IBAN.b};Messe;Berg;Anna;040 99`,
      "1;;;;;;;Lorenz;Cem;",
      "2;Papier Kern;Bonn;;;;;;;",
    );
    const vorschau = await csv.previewCsvImport(neu, options("kontakte", AKTUALISIEREN));
    expect(vorschau.counts).toMatchObject({ neu: 1, geaendert: 1, unveraendert: 0, fehler: 0 });
    expect(vorschau.rows[0]!.aenderungen).toEqual([
      { feld: "Ort", vorher: "Hamburg", nachher: "Kiel" },
      {
        feld: "Bankverbindung",
        vorher: "DE89 3704 0044 0532 0130 00, COBADEFFXXX, Hausbank",
        nachher: "DE89 3704 0044 0532 0130 00, COBADEFFXXX, Hausbank · DE02 1203 0000 0000 2020 51",
      },
      { feld: "Tags", vorher: "", nachher: "Messe" },
      { feld: "Ansprechpartner", vorher: "", nachher: "Cem Lorenz, Anna Berg" },
      { feld: "E-Mail (Allgemein)", vorher: "info@nordwerk.example", nachher: "neu@nordwerk.example" },
    ]);
    expect(await csv.runCsvImport(actor, neu, options("kontakte", AKTUALISIEREN))).toEqual({ created: 1, updated: 1, duplicates: 0, failed: 0 });
    const k = await kontakt("Nordwerk GmbH");
    expect(k).toMatchObject({
      ort: "Kiel",
      strasse: "Weg 1",
      email: "neu@nordwerk.example",
      telefon: "040 1",
      iban: IBAN.a,
      paymentTermDays: 30,
      notizen: ["Mag Tee"],
    });
    expect(k.personen.map((p) => [p.name, p.telefon, p.email])).toEqual([
      ["Anna Berg", "040 99", "berg@nordwerk.example"],
      ["Bodo Kern", "", ""],
      ["Cem Lorenz", "", ""],
    ]);
    // Dieselbe Datei noch einmal ändert nichts mehr
    expect((await csv.previewCsvImport(neu, options("kontakte", AKTUALISIEREN))).counts).toMatchObject({ geaendert: 0, unveraendert: 2 });
    await expect(csv.runCsvImport(actor, neu, options("kontakte", AKTUALISIEREN))).rejects.toThrow("Nichts zu übernehmen");
  });

  it("ändert keinen Kontakt, den die Zeile nicht eindeutig meint", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Lieferantennummer;Firma", "1;;Nordwerk GmbH", "2;L-2;Papier Kern"), options("kontakte"));
    const zeilen = await csv.previewCsvImport(
      bytes("Kundennummer;Lieferantennummer;Firma;Ort", "1;L-2;Nordwerk GmbH;Kiel", "9;;Papier Kern;Kiel", "1;;Nordwerk GmbH;Kiel", ";;nordwerk gmbh;Bonn"),
      options("kontakte", AKTUALISIEREN),
    );
    expect(zeilen.rows.map((r) => [r.status, r.message])).toEqual([
      ["fehler", "Passt zu mehreren Kontakten: Nordwerk GmbH, Papier Kern"],
      ["fehler", "Am Kontakt „Papier Kern“ steht Kundennummer 2"],
      ["geaendert", null],
      ["fehler", "Derselbe Kontakt wie in Zeile 4"],
    ]);
  });

  it("lässt eine deaktivierte IBAN deaktiviert und sagt es in der Vorschau", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Firma;IBAN", `1;Nordwerk GmbH;${IBAN.a}`), options("kontakte"));
    const { id, version } = await kontakt("Nordwerk GmbH");
    const konten = [
      { iban: IBAN.a, bevorzugt: true },
      { iban: IBAN.b, bevorzugt: false, aktiv: false },
    ];
    await s.setKontaktBankverbindungen(actor, { id, version, bankverbindungen: konten });
    const datei = (ort: string) => bytes("Kundennummer;Firma;IBAN;Ort", `1;Nordwerk GmbH;${IBAN.b};${ort}`);
    const hinweis = "IBAN DE02 1203 0000 0000 2020 51 ist am Kontakt deaktiviert und bleibt es";
    const vorschau = async (ort: string) => (await csv.previewCsvImport(datei(ort), options("kontakte", AKTUALISIEREN))).rows.map((r) => [r.status, r.message]);
    expect(await vorschau("")).toEqual([["unveraendert", hinweis]]);
    expect(await vorschau("Kiel")).toEqual([["geaendert", hinweis]]);
    await csv.runCsvImport(actor, datei("Kiel"), options("kontakte", AKTUALISIEREN));
    const danach = await kontakt("Nordwerk GmbH");
    expect(danach.ort).toBe("Kiel");
    expect(danach.bankverbindungen.map((b) => [b.iban, b.aktiv])).toEqual([
      [IBAN.a, true],
      [IBAN.b, false],
    ]);
  });

  it("überschreibt keine andere Firma mit demselben Namen", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Firma;USt-IdNr.;Ort", "1;Nordwerk GmbH;DE129273398;Kiel"), options("kontakte"));
    const plan = (zeile: string) => csv.previewCsvImport(bytes("Firma;USt-IdNr.;Ort", zeile), options("kontakte", AKTUALISIEREN));
    expect((await plan("Nordwerk GmbH;DE136695976;Bonn")).rows.map((r) => [r.status, r.message])).toEqual([
      ["fehler", "Am Kontakt „Nordwerk GmbH“ steht eine andere USt-IdNr. (DE129273398); lege eine zweite Firma mit diesem Namen von Hand an"],
    ]);
    // Ohne USt-IdNr. in der Datei oder mit derselben bleibt es der Kontakt
    expect((await plan("Nordwerk GmbH;;Bonn")).counts).toMatchObject({ geaendert: 1, fehler: 0 });
    expect((await plan("Nordwerk GmbH;DE 129 273 398;Bonn")).counts).toMatchObject({ geaendert: 1, fehler: 0 });
  });

  it("prüft das Skonto des Kontakts schon in der Vorschau; die übrigen Zeilen kommen an", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Firma;Zahlungsziel in Tagen", "1;Nordwerk GmbH;30", "2;Papier Kern;30"), options("kontakte"));
    await sql`update contacts set skonto = '[{"percent": 200, "days": 20}]'::jsonb where name = 'Nordwerk GmbH'`;
    const datei = bytes("Kundennummer;Firma;Zahlungsziel in Tagen", "1;Nordwerk GmbH;10", "2;Papier Kern;10");
    const { rows } = await csv.previewCsvImport(datei, options("kontakte", AKTUALISIEREN));
    expect(rows.map((r) => [r.status, r.message])).toEqual([
      ["fehler", expect.stringMatching(/^Zahlungsziel: .*Skonto/)],
      ["geaendert", null],
    ]);
    expect(await csv.runCsvImport(actor, datei, options("kontakte", AKTUALISIEREN))).toEqual({ created: 0, updated: 1, duplicates: 0, failed: 1 });
    expect([(await kontakt("Nordwerk GmbH")).paymentTermDays, (await kontakt("Papier Kern")).paymentTermDays]).toEqual([30, 10]);
  });

  it("überschreibt nicht, was jemand während des Einlesens am Kontakt speichert", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Firma;Ort", "1;Nordwerk GmbH;Hamburg"), options("kontakte"));
    const { id } = await kontakt("Nordwerk GmbH");
    const { applyContactUpdateImport, planContactUpdateImport } = await import("../stammdaten/kontakt-import-aktualisieren.ts");
    const { gepruefteKontakte } = await import("../stammdaten/kontakt-import.ts");
    const { CONTACT_FIELDS, readCsvTable, suggestMapping } = await import("@haben/import");
    const { db } = await import("../../db/index.ts");
    const gelesen = readCsvTable(bytes("Kundennummer;Firma;Ort", "1;Nordwerk GmbH;Kiel"), { encoding: "auto", delimiter: "auto" });
    if (!gelesen.ok) throw new Error(gelesen.error);
    const geplant = await planContactUpdateImport(db, gepruefteKontakte(gelesen.table, suggestMapping(gelesen.table.header, CONTACT_FIELDS)));
    await s.updateContact(actor, id, { ...(await kontakt("Nordwerk GmbH")), strasse: "Neuer Weg 5" } as never);
    await expect(db.transaction((tx) => applyContactUpdateImport(tx, actor, geplant))).rejects.toThrow();
    expect(await kontakt("Nordwerk GmbH")).toMatchObject({ ort: "Hamburg", strasse: "Neuer Weg 5" });
  });

  it("macht aus einer Person zu einer Firma einen Ansprechpartner statt eines neuen Namens", async () => {
    await csv.runCsvImport(actor, bytes("Kundennummer;Firma", "1;Nordwerk GmbH"), options("kontakte"));
    await csv.runCsvImport(actor, bytes("Kundennummer;Vorname;Nachname", "1;Anna;Berg"), options("kontakte", AKTUALISIEREN));
    expect((await kontakt("Nordwerk GmbH")).personen.map((p) => p.name)).toEqual(["Anna Berg"]);
  });

  it("liest den eigenen Export wieder ein, ohne etwas zu ändern oder zu verlieren", async () => {
    await csv.runCsvImport(actor, bytes(...VOLL), options("kontakte"));
    await csv.runCsvImport(
      actor,
      bytes("Lieferantennummer;Anrede;Titel;Vorname;Nachname;Telefon;Tags;Steuernummer", "L-1;Frau;Dr.;Erika;Muster;+49 40 7;Messe, Stamm;12/345/67890"),
      options("kontakte"),
    );
    const export1 = await csv.kontakteAlsCsv(null);
    expect((await csv.previewCsvImport(export1, options("kontakte", AKTUALISIEREN))).counts).toEqual({
      neu: 0,
      dublette: 0,
      fehler: 0,
      geaendert: 0,
      unveraendert: 2,
    });
    await leeren(sql)`truncate contact_notes, contact_persons, contact_tags, tags, contact_versions, contacts cascade`;
    expect(await csv.runCsvImport(actor, export1, options("kontakte"))).toEqual({ created: 2, duplicates: 0, failed: 0 });
    expect(new TextDecoder().decode(await csv.kontakteAlsCsv(null))).toBe(new TextDecoder().decode(export1));
  });

  it("gibt fehlerhafte Zeilen mit dem Grund zurück; ausgebessert lassen sie sich einlesen", async () => {
    const datei = bytes("Firma;IBAN;Ansprechpartner: Vorname", "Gut GmbH;;", "Schlecht GmbH;DE00;", "Halb GmbH;;Anna");
    const fehler = new TextDecoder().decode(await csv.csvImportFehler(datei, options("kontakte")));
    expect(
      fehler
        .replace(/^\uFEFF/, "")
        .trim()
        .split("\r\n"),
    ).toEqual([
      "Firma;IBAN;Ansprechpartner: Vorname;Fehler",
      "Schlecht GmbH;DE00;;IBAN: „DE00“ ist ungültig (Prüfziffer oder Länge)",
      "Halb GmbH;;Anna;Ansprechpartner: Der Nachname fehlt zu „Anna“",
    ]);
  });

  it("fragt nach Einheiten, die es noch nicht gibt, und legt sie mit den Artikeln an", async () => {
    const datei = bytes("Bezeichnung;Einheit;Nettopreis;Steuersatz", "Kies;Palette;80,00;19", "Folie;Rolle;12,00;19", "Hilfe;Std.;50,00;19");
    const ohne = await csv.previewCsvImport(datei, options("artikel"));
    expect([ohne.units, ohne.counts.neu, ohne.counts.fehler]).toEqual([["Palette", "Rolle"], 1, 2]);
    const mit = await csv.previewCsvImport(datei, options("artikel", { createUnits: true }));
    expect([mit.units, mit.counts.neu, mit.counts.fehler]).toEqual([[], 3, 0]);
    expect(await csv.runCsvImport(actor, datei, options("artikel", { createUnits: true }))).toEqual({ created: 3, duplicates: 0, failed: 0 });
    expect((await s.listUnits()).map((u) => [u.label, u.code])).toEqual([
      ["Palette", "XPX"],
      ["Rolle", "XRO"],
    ]);
  });
});
