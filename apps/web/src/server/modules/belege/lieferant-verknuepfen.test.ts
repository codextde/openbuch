import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "./test-kontierung.ts";
import { completion, startTestService, type TestService } from "./test-ki-dienst.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3]);
const IBAN = "DE02120300000000202051";

const antwort = (felder: Record<string, unknown>) => ({
  lieferant: "Hostwerk Cloud Services",
  lieferantUstId: null,
  lieferantIban: null,
  lieferantIbanFundstelle: null,
  lieferantStrasse: null,
  lieferantPlz: null,
  lieferantOrt: null,
  lieferantLand: null,
  lieferantEmail: null,
  empfaenger: null,
  empfaengerUstId: null,
  rechnungsnummer: "HW-2026-09",
  belegdatum: "2026-09-29",
  faelligAm: null,
  waehrung: "EUR",
  istGutschrift: false,
  betraege: [{ steuersatz: "19", netto: "100.00", steuer: "19.00" }],
  brutto: "119.00",
  kategorie: "telefon",
  hinweis: null,
  ...felder,
});

describe.skipIf(!testDatabaseUrl)("Lieferant nach dem Auslesen verknüpfen (Postgres, BE-051)", () => {
  let documents: typeof import("./documents.ts");
  let verknuepfen: typeof import("./lieferant-verknuepfen.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let service: TestService;
  let sql: postgres.Sql;
  const actor = "test-user";
  let zaehler = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    service = await startTestService(() => ({ body: completion(JSON.stringify(antwort({}))) }));
    Object.assign(process.env, { EXTRACTION_BASE_URL: service.baseUrl, EXTRACTION_MODEL: "qwen2.5vl:7b", EXTRACTION_TIMEOUT_SECONDS: "10" });
    documents = await import("./documents.ts");
    verknuepfen = await import("./lieferant-verknuepfen.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await service?.close();
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, document_amounts, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, kontenrahmen, versteuerung) values (1, 'Testfirma', 'SKR03', 'ist')`;
  });

  async function kontakt(name: string, felder: { ustId?: string; iban?: string; plz?: string; lieferant?: boolean } = {}): Promise<string> {
    const [zeile] = await sql`insert into contacts (name, ust_id, iban, plz, is_customer, is_supplier)
      values (${name}, ${felder.ustId ?? ""}, ${felder.iban ?? ""}, ${felder.plz ?? ""}, ${felder.lieferant === false}, ${felder.lieferant !== false}) returning id`;
    return zeile!.id;
  }
  async function foto(felder: Record<string, unknown> = {}): Promise<string> {
    service.reply(() => ({ body: completion(JSON.stringify(antwort(felder))) }));
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([...JPEG, ++zaehler]), filename: `beleg-${zaehler}.jpg` });
    return id;
  }
  const beleg = async (id: string) => (await documents.getDocument(id))!.document;
  const waehlen = async (id: string, supplierContactId: string | null) => {
    const { supplierName, supplierUstId, invoiceNumber, documentDate } = await beleg(id);
    const amounts = [{ taxRate: 1900 as const, net: 10_000, tax: 1_900 }];
    const eingabe = { supplierName, supplierUstId, invoiceNumber, documentDate, dueDate: null, payment: "bank" as const, note: "", amounts };
    await documents.updateDocument(actor, id, mitKontierung({ ...eingabe, category: "telefon", supplierContactId }));
  };

  it("verknüpft über die USt-IdNr., vermerkt es und lässt Name am Beleg und Kontakt, wie sie sind", async () => {
    const hostwerk = await kontakt("Hostwerk GmbH", { ustId: "DE123475223" });
    const id = await foto({ lieferantUstId: "DE 123 475 223" });
    const doc = await beleg(id);
    expect(doc).toMatchObject({ supplierContactId: hostwerk, supplierName: "Hostwerk Cloud Services", status: "neu" });
    expect(await verknuepfen.lieferantHinweis(doc)).toEqual({ erkannt: { contactId: hostwerk, merkmale: ["ustId", "aehnlich"] }, zurWahl: [] });
    expect((await sql`select name, ust_id from contacts where id = ${hostwerk}`)[0]).toEqual({ name: "Hostwerk GmbH", ust_id: "DE123475223" });
    expect(await sql`select 1 from openbuch_kontakt_aliase`).toHaveLength(0);
  });

  it("verknüpft weder Kunden noch archivierte Kontakte und nennt mehrere Treffer nur zur Wahl", async () => {
    await kontakt("Hostwerk Kunde", { ustId: "DE123475223", lieferant: false });
    const archiviert = await kontakt("Hostwerk Alt", { ustId: "DE123475223" });
    await sql`update contacts set archived_at = now() where id = ${archiviert}`;
    const ohne = await beleg(await foto({ lieferantUstId: "DE123475223" }));
    expect(ohne.supplierContactId).toBeNull();
    expect((await verknuepfen.lieferantHinweis(ohne)).zurWahl).toEqual([]);

    const [eins, zwei] = [await kontakt("Hostwerk Nord", { iban: IBAN }), await kontakt("Hostwerk Süd", { iban: IBAN })];
    const mehrere = await beleg(await foto({ lieferant: "Rechenzentrum", lieferantIban: IBAN }));
    expect(mehrere.supplierContactId).toBeNull();
    expect((await verknuepfen.lieferantHinweis(mehrere)).zurWahl.map((k) => k.id)).toEqual([eins, zwei]);
  });

  it("lernt den gedruckten Namen aus der Wahl von Hand und vergisst ihn, wenn die Wahl falsch war", async () => {
    const [richtig, falsch] = [await kontakt("Rechenwerk GmbH"), await kontakt("Andere GmbH")];
    const erster = await foto();
    expect((await beleg(erster)).supplierContactId).toBeNull();
    await waehlen(erster, falsch);
    await waehlen(erster, richtig);
    expect(await sql`select contact_id, name from openbuch_kontakt_aliase`).toEqual([{ contact_id: richtig, name: "Hostwerk Cloud Services" }]);

    const zweiter = await beleg(await foto({ lieferant: "HOSTWERK Cloud Services" }));
    expect(zweiter.supplierContactId).toBe(richtig);
    expect((await verknuepfen.lieferantHinweis(zweiter)).erkannt?.merkmale).toEqual(["alias"]);

    await waehlen(zweiter.id, null);
    const geloest = await beleg(zweiter.id);
    expect(geloest.supplierContactId).toBeNull();
    expect(await sql`select 1 from openbuch_lieferanten_erkennung`).toHaveLength(0);
    expect(await sql`select 1 from openbuch_kontakt_aliase`).toHaveLength(0);
  });

  it("behält beim Zusammenführen gelernte Namen und erkennt den alten Kontakt am bleibenden", async () => {
    const [ziel, quelle] = [await kontakt("Rechenwerk GmbH"), await kontakt("Cloudhaus GmbH")];
    await waehlen(await foto(), quelle);
    await stammdaten.kontakteZusammenfuehren(actor, { ziel, quelle });
    expect((await beleg(await foto())).supplierContactId).toBe(ziel);
    expect((await beleg(await foto({ lieferant: "Cloudhaus" }))).supplierContactId).toBe(ziel);
  });

  it("verknüpft eine eigene Rechnung nicht mit einem Lieferanten", async () => {
    await sql`update company set ust_id = 'DE999999999'`;
    await kontakt("Testfirma");
    const doc = await beleg(await foto({ lieferant: "Testfirma", lieferantUstId: "DE999999999" }));
    expect(doc.extraction?.eigeneRechnung).toBeTruthy();
    expect(doc.supplierContactId).toBeNull();
    expect(await verknuepfen.lieferantHinweis(doc)).toEqual({ erkannt: null, zurWahl: [] });
  });
});
