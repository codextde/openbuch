import { getTableColumns, getTableName } from "drizzle-orm";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* Kontakte zusammenführen, in Mengen ändern und mitnehmen (docs/kontakte.md). Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Kontakte zusammenführen und Sammelaktionen (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let s: typeof import("./index.ts");
  let listen: typeof import("../rechnungen/invoices.ts");
  let umhaengen: typeof import("./kontakte-umhaengen.ts");
  const actor = "test-user";
  const IBAN = { a: "DE89370400440532013000", b: "DE02120300000000202051" };

  const eingabe = (extra: Record<string, unknown> = {}) => ({
    kundennummer: "",
    name: "Nordwerk GmbH",
    strasse: "Hafenweg 3",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "buchhaltung@nordwerk.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...extra,
  });
  const anlegen = async (extra: Record<string, unknown> = {}) => (await s.createContact(actor, eingabe(extra))).id;
  const lese = async (id: string) => (await s.getContact(id))!.contact;
  const rechnung = (contactId: string, extra: Record<string, unknown> = {}) => ({
    contactId,
    issueDate: "2026-10-01",
    serviceFrom: "2026-09-30",
    serviceTo: null,
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    lines: [{ description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice: 50_000, taxRate: 1900 as const }],
    ...extra,
  });

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../rechnungen/index.ts");
    listen = await import("../rechnungen/invoices.ts");
    s = await import("./index.ts");
    umhaengen = await import("./kontakte-umhaengen.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_beleg_kontakte, openbuch_beleg_empfaenger, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, documents, contact_versions, contacts, tags, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000')`;
  });

  it("nimmt Entwürfe, Personen, Notizen und Kontaktwege mit und lässt Festgeschriebenes stehen", async () => {
    const bleibt = await anlegen({ kundennummer: "K-1", iban: IBAN.a, tags: ["Messe"] });
    const doppelt = await anlegen({
      kundennummer: "K-2",
      name: "Nordwerk",
      email: "info@nordwerk.example",
      telefon: "+49 40 1234",
      ustId: "DE129273398",
      iban: IBAN.b,
      isSupplier: true,
      gln: "4399901000001",
      tags: ["Messe", "Stammkunde"],
    });
    await s.setLieferanschriften(actor, doppelt, [{ name: "Lager", strasse: "Kai 1", plz: "20457", ort: "Hamburg", land: "DE", vorgabe: true }]);
    await s.createContactPerson(actor, bleibt, { name: "Anna Berg", isDefault: true });
    await s.createContactPerson(actor, doppelt, { name: "Bodo Kern", isDefault: true });
    await s.createContactNote(actor, doppelt, "Mag Anrufe am Vormittag");
    const entwurf = await rechnungen.createDraft(actor, rechnung(doppelt));
    const fest = await rechnungen.finalizeInvoice(actor, (await rechnungen.createDraft(actor, rechnung(doppelt))).id, kleinunternehmerStand);

    const vorschau = await s.zusammenfuehrenVorschau(bleibt, doppelt);
    expect(vorschau.unterschiede.map(({ feld, a, b }) => [feld, a, b])).toEqual([
      ["name", "Nordwerk GmbH", "Nordwerk"],
      ["ustId", "", "DE129273398"],
      ["gln", "", "4399901000001"],
    ]);
    expect(vorschau.b.bleibt).toEqual([{ label: "Rechnungen", anzahl: 1 }]);
    expect(vorschau.b.wandert).toContainEqual({ label: "Rechnungsentwürfe", anzahl: 1 });

    await s.kontakteZusammenfuehren(actor, { ziel: bleibt, quelle: doppelt });
    const ziel = await lese(bleibt);
    expect(ziel).toMatchObject({
      name: "Nordwerk GmbH",
      kundennummer: "K-1",
      ustId: "DE129273398",
      gln: "4399901000001",
      isCustomer: true,
      isSupplier: true,
      iban: IBAN.a,
      email: "buchhaltung@nordwerk.example, info@nordwerk.example",
      telefon: "+49 40 1234",
    });
    expect(ziel.bankverbindungen.map((b) => [b.iban, b.bevorzugt])).toEqual([
      [IBAN.a, true],
      [IBAN.b, false],
    ]);
    expect(ziel.lieferanschriften).toMatchObject([{ name: "Lager", vorgabe: true }]);
    expect((await s.listContactPersons(bleibt)).map((p) => [p.name, p.isDefault])).toEqual([
      ["Anna Berg", true],
      ["Bodo Kern", false],
    ]);
    expect(await s.listContactNotes(bleibt)).toHaveLength(1);
    expect(await sql`select t.name from contact_tags ct join tags t on t.id = ct.tag_id where contact_id = ${bleibt} order by 1`).toMatchObject([
      { name: "Messe" },
      { name: "Stammkunde" },
    ]);

    // Der Entwurf wandert; die festgeschriebene Rechnung behält ihren Kontakt und zählt trotzdem zum bleibenden
    expect(await sql`select contact_id from invoices where id in (${entwurf.id}, ${fest.id}) order by status`).toEqual([
      { contact_id: bleibt },
      { contact_id: doppelt },
    ]);
    expect((await listen.listInvoicesOfContact("2026-10-02", bleibt)).map((i) => i.id).sort()).toEqual([entwurf.id, fest.id].sort());
    expect((await rechnungen.getInvoice(fest.id))!.invoice).toMatchObject({ contactId: bleibt, buyer: { name: "Nordwerk" } });

    const alt = await lese(doppelt);
    expect(alt).toMatchObject({ zusammengefuehrtIn: bleibt });
    expect(alt.archivedAt).not.toBeNull();
    await expect(s.setContactArchived(actor, doppelt, false)).rejects.toThrow("in einem anderen aufgegangen");
    await expect(s.kontakteZusammenfuehren(actor, { ziel: doppelt, quelle: bleibt })).rejects.toThrow("schon mit einem anderen Kontakt zusammengeführt");
    // Wer noch den alten Kontakt nennt (REST-API, offenes Formular), landet beim bleibenden
    expect((await rechnungen.createDraft(actor, rechnung(doppelt))).contactId).toBe(bleibt);
  });

  it("übernimmt genau die gewählten Felder und gibt eine Kundennummer weiter, wenn eine fehlt", async () => {
    const bleibt = await anlegen({ name: "Alt & Neu KG", isCustomer: false, isSupplier: true, strasse: "Altweg 1" });
    const doppelt = await anlegen({ kundennummer: "K-7", name: "Alt und Neu KG", strasse: "Neuweg 2", plz: "28195", ort: "Bremen", paymentTermDays: 30 });
    await s.kontakteZusammenfuehren(actor, { ziel: bleibt, quelle: doppelt, vonQuelle: ["anschrift", "zahlung"] });
    expect(await lese(bleibt)).toMatchObject({
      name: "Alt & Neu KG",
      strasse: "Neuweg 2",
      ort: "Bremen",
      paymentTermDays: 30,
      kundennummer: "K-7",
      isCustomer: true,
    });
    expect((await lese(doppelt)).kundennummer).toBeNull();
  });

  it("zeigt Erinnerungen, Markenprofil, Zahlungskonto, Vermerk und Personenkonten und nimmt sie mit", async () => {
    const [marke] = await sql`insert into letterhead_profiles (name, is_default, settings) values ('Nord', true, '{}'::jsonb) returning id`;
    const [konto] = await sql`insert into bankverbindungen (bezeichnung, iban) values ('Projektkonto', ${IBAN.b}) returning id`;
    const bleibt = await anlegen({ name: "Eins", debitorNr: 10001 });
    const doppelt = await anlegen({ name: "Eins", isSupplier: true, debitorNr: 10002, kreditorNr: 70002, eInvoiceExemption: "kleinunternehmer" });
    await sql`update contacts set payment_reminders = true, letterhead_profile_id = ${marke!.id}, bankverbindung_id = ${konto!.id} where id = ${doppelt}`;

    const { unterschiede } = await s.zusammenfuehrenVorschau(bleibt, doppelt);
    expect(unterschiede.map(({ label, a, b }) => [label, a, b])).toEqual([
      ["Markenprofil", "", "Nord"],
      ["Zahlungskonto", "", "Projektkonto"],
      ["Zahlungserinnerungen vorbereiten", "nein", "ja"],
      ["Vermerk zur E-Rechnung", "", "Lieferant ist Kleinunternehmer"],
      ["DATEV-Debitor", "10001", "10002"],
      ["DATEV-Kreditor", "", "70002"],
    ]);
    await s.kontakteZusammenfuehren(actor, {
      ziel: bleibt,
      quelle: doppelt,
      vonQuelle: ["markenprofil", "zahlungskonto", "erinnerungen", "eRechnung", "debitor", "kreditor"],
    });
    expect(await lese(bleibt)).toMatchObject({
      letterheadProfileId: marke!.id,
      bankverbindungId: konto!.id,
      paymentReminders: true,
      eInvoiceExemption: "kleinunternehmer",
      debitorNr: 10002,
      kreditorNr: 70002,
    });
    expect(await lese(doppelt)).toMatchObject({ debitorNr: null, kreditorNr: null });
  });

  it("vergleicht jede Spalte des Kontakts oder führt sie selbst zusammen", async () => {
    const { VERGLICHENE_SPALTEN } = await import("./kontakte-vergleich.ts");
    const { contacts } = await import("../../db/schema.ts");
    // Zusammengeführt statt gewählt, je Kontakt eigen oder nur Herkunft und Verwaltung
    const selbst = ["isCustomer", "isSupplier", "kundennummer", "email", "telefon", "kommunikation", "iban", "bankverbindungen", "lieferanschriften"];
    const herkunft = ["lexofficeId", "sevdeskId", "fastbillId", "mocoId", "papierkramId", "externalSource", "externalId"];
    const verwaltung = ["id", "version", "archivedAt", "createdAt", "updatedAt"];
    const eingeordnet = new Set<string>([...VERGLICHENE_SPALTEN, ...selbst, ...herkunft, ...verwaltung]);
    expect(Object.keys(getTableColumns(contacts)).filter((spalte) => !eingeordnet.has(spalte))).toEqual([]);
  });

  it("folgt auch nach dem zweiten Zusammenführen bis zum letzten Kontakt", async () => {
    const [a, b, c] = [await anlegen({ name: "Eins" }), await anlegen({ name: "Zwei" }), await anlegen({ name: "Drei" })];
    const fest = await rechnungen.finalizeInvoice(actor, (await rechnungen.createDraft(actor, rechnung(a))).id, kleinunternehmerStand);
    await s.kontakteZusammenfuehren(actor, { ziel: b, quelle: a });
    await s.kontakteZusammenfuehren(actor, { ziel: c, quelle: b });
    expect((await listen.listInvoicesOfContact("2026-10-02", c)).map((i) => i.id)).toEqual([fest.id]);
    expect((await lese(a)).zusammengefuehrtIn).toBe(c);
  });

  it("lehnt die Laufkundschaft, denselben Kontakt und ein archiviertes Ziel ab", async () => {
    const [a, b] = [await anlegen({ name: "Eins" }), await anlegen({ name: "Zwei" })];
    const { id: lauf } = await s.laufkundschaftFuerBeleg(actor);
    await expect(s.kontakteZusammenfuehren(actor, { ziel: a, quelle: a })).rejects.toThrow("zwei verschiedene");
    await expect(s.kontakteZusammenfuehren(actor, { ziel: a, quelle: lauf })).rejects.toThrow("Laufkundschaft");
    await s.setContactArchived(actor, a, true);
    await expect(s.kontakteZusammenfuehren(actor, { ziel: a, quelle: b })).rejects.toThrow("archiviert");
  });

  it("ordnet jeden Fremdschlüssel auf contacts ein: er wandert oder bleibt", async () => {
    const rows = await sql`select c.conrelid::regclass::text as tabelle, a.attname as spalte from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where c.contype = 'f' and c.confrelid = 'contacts'::regclass`;
    const spalten = [...umhaengen.WANDERT.map((v) => v.spalte), ...umhaengen.BLEIBT.map((v) => v.spalte), ...umhaengen.BLEIBT_STILL];
    const eingeordnet = new Set(spalten.map((spalte) => `${getTableName(spalte.table)}.${spalte.name}`));
    expect([...eingeordnet, "openbuch_kontaktangaben.id"].sort()).toEqual(rows.map((row) => `${row.tabelle}.${row.spalte}`).sort());
  });

  it("ändert viele Kontakte auf einmal und nennt, was nicht ging", async () => {
    const [kunde, lieferant, mitSkonto] = [
      await anlegen({ name: "Kunde" }),
      await anlegen({ name: "Lieferant", isCustomer: false, isSupplier: true }),
      await anlegen({ name: "Skonto", paymentTermDays: 30, skonto: [{ percent: 200, days: 20 }] }),
    ];
    const ids = [kunde, lieferant, mitSkonto];
    expect(await s.kontakteSammelaktion(actor, { ids, aktion: { art: "zahlungsziel", tage: 10 } })).toEqual({
      geaendert: 1,
      ausgelassen: [
        { id: lieferant, name: "Lieferant", grund: "kein Kunde" },
        { id: mitSkonto, name: "Skonto", grund: "eigenes Skonto läuft länger als das Zahlungsziel" },
      ],
    });
    expect(await s.kontakteSammelaktion(actor, { ids, aktion: { art: "tagsHinzufuegen", tags: ["Messe"] } })).toMatchObject({ geaendert: 3, ausgelassen: [] });
    expect(await s.kontakteSammelaktion(actor, { ids, aktion: { art: "tagsHinzufuegen", tags: ["messe"] } })).toMatchObject({ geaendert: 0 });
    const [tag] = await sql`select id from tags`;
    expect(await s.kontakteSammelaktion(actor, { ids: [kunde], aktion: { art: "tagsEntfernen", tagIds: [tag!.id] } })).toMatchObject({ geaendert: 1 });
    expect(await s.kontakteSammelaktion(actor, { ids, aktion: { art: "archivieren" } })).toMatchObject({ geaendert: 3 });
    expect(await s.kontakteSammelaktion(actor, { ids: [kunde], aktion: { art: "wiederherstellen" } })).toMatchObject({ geaendert: 1 });
    await rechnungen.createDraft(actor, rechnung(kunde));
    expect(await s.kontakteSammelaktion(actor, { ids, aktion: { art: "loeschen" } })).toEqual({
      geaendert: 2,
      ausgelassen: [{ id: kunde, name: "Kunde", grund: "Rechnungen" }],
    });
    expect(await sql`select name from contacts`).toMatchObject([{ name: "Kunde" }]);
  });

  it("schlägt Dubletten vor, nicht aber archivierte und die Laufkundschaft", async () => {
    const a = await anlegen({ name: "Rheinpixel GmbH", ustId: "DE129273398" });
    const b = await anlegen({ name: "Rheinpixl", ustId: "DE 129273398" });
    const c = await anlegen({ name: "Rheinpixel" });
    await s.setContactArchived(actor, c, true);
    const { paare, gesamt } = await s.kontaktDubletten();
    expect(gesamt).toBe(1);
    expect(paare[0]!.gruende).toEqual(["ustId", "name"]);
    expect([paare[0]!.a.id, paare[0]!.b.id].sort()).toEqual([a, b].sort());
  });

  it("schreibt CSV mit einer Zeile je Person und eine vCard mit denselben Personen", async () => {
    const id = await anlegen({ kundennummer: "K-1", name: "=Nordwerk; GmbH", telefon: "+49 40 1234", paymentTermDays: 30, tags: ["Messe"] });
    await s.createContactPerson(actor, id, {
      name: "Dr. Anna Berg",
      person: { anrede: "Frau", titel: "Dr.", vorname: "Anna", nachname: "Berg" },
      email: "berg@nordwerk.example",
    });
    await s.createContactPerson(actor, id, { name: "Bodo Kern" });
    const { kontakteAlsCsv } = await import("../datenimport/index.ts");
    const { kontakteAlsVcard } = await import("../carddav/index.ts");
    const { readCsvTable } = await import("@haben/import");
    const gelesen = readCsvTable(await kontakteAlsCsv([id]), { encoding: "auto", delimiter: "auto" });
    if (!gelesen.ok) throw new Error(gelesen.error);
    const { header, rows } = gelesen.table;
    const spalte = (name: string) => rows.map((row) => row.cells[header.indexOf(name)]);
    expect(spalte("Kundennummer")).toEqual(["K-1", "K-1"]);
    expect(spalte("Firma")).toEqual(["'=Nordwerk; GmbH", "'=Nordwerk; GmbH"]);
    expect(spalte("Zahlungsziel in Tagen")).toEqual(["30", ""]);
    expect(spalte("Ansprechpartner: Nachname").sort()).toEqual(["Berg", "Bodo Kern"]);
    const vcard = await kontakteAlsVcard(null);
    expect(vcard.match(/BEGIN:VCARD/g)).toHaveLength(3);
    expect(vcard).toContain("N:Berg;Anna;;Dr.;");
  });
});
