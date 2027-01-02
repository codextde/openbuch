import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { StoredConfirmation, StoredDeliveryNote } from "../../../db/schema.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { pdfText } from "../test-pdf-text.ts";

/* Eigener Titel, Bezeichnung des Datums und Markenprofil an Auftragsbestätigung und Lieferschein, samt Kopie und Folgebeleg */

describe.skipIf(!testDatabaseUrl)("Kopf von Auftragsbestätigung und Lieferschein (Postgres)", () => {
  let r: typeof import("../index.ts");
  let stamm: typeof import("../../stammdaten/index.ts");
  let portal: typeof import("../../kundenportal/beleg.ts");
  let mail: typeof import("./beleg-mail.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-01";
  let contactId: string;

  const line = { description: "Beratung", quantity: 2000, unit: "Std.", unitPrice: 100_00, taxRate: 1900 };
  const frei = (extra = {}) => ({ contactId, lines: [{ description: "Beratung", quantity: 2000, unit: "Std." }], ...extra });
  /** Wie die Serverfunktion: erst das Schema, dann das Modul */
  const bestaetige = async (extra: object = {}) => {
    const input = r.orderConfirmationInputSchema.parse({ contactId, lines: [line], ...extra });
    const { confirmation } = await r.createOrderConfirmation(actor, input, heute, { id: crypto.randomUUID() });
    const [row] = await sql<{ id: string; document: StoredConfirmation }[]>`select id, document from order_confirmations where id = ${confirmation.id}`;
    return row!;
  };
  const festgeschrieben = async (id: string) => {
    await r.finalizeDeliveryNote(actor, id);
    const [row] = await sql<{ document: StoredDeliveryNote }[]>`select document from delivery_notes where id = ${id}`;
    return row!.document;
  };

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    r = await import("../index.ts");
    stamm = await import("../../stammdaten/index.ts");
    portal = await import("../../kundenportal/beleg.ts");
    mail = await import("./beleg-mail.ts");
  }, 240_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate delivery_note_drafts, delivery_notes, order_confirmations, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, text_blocks, contact_versions, contacts, letterhead_profiles, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    const kontakt = { kundennummer: "", name: "Nordwerk GmbH", strasse: "Hafenstraße 5", plz: "20457", ort: "Hamburg", land: "DE", email: "", ustId: "" };
    contactId = (await stamm.createContact(actor, { ...kontakt, leitwegId: "", defaultFormat: null, isCustomer: true })).id;
  });

  describe("eigener Titel", () => {
    it("steht auf Auftragsbestätigung, Portal, Mail und Dateiname, in der Kopie und als Bezug auf dem Folgebeleg", async () => {
      const { id, document } = await bestaetige({ title: " Bestellbestätigung " });
      expect(document.title).toBe("Bestellbestätigung");
      const datei = (await r.loadOrderConfirmationPdf(id))!;
      expect(datei.filename).toBe(`Bestellbestätigung-${document.number}-Testfirma.pdf`);
      expect(pdfText(datei.pdf)).toMatch(/Bestellbestätigung\s+Auftragsbestätigung/);
      expect((await portal.ladeBeleg({ kind: "auftragsbestaetigung", id }))!.ansicht.titel).toBe("Bestellbestätigung");
      expect((await r.bestaetigungMailDraft({ kind: "auftragsbestaetigung", id })).subject).toBe(`Bestellbestätigung ${document.number} von Testfirma`);
      expect((await r.bestaetigungsvorlage(id)).title).toBe("Bestellbestätigung");

      const lieferung = await r.createDeliveryNoteDraft(actor, id, heute);
      const lieferschein = await festgeschrieben(lieferung.id);
      expect(lieferschein.title).toBeUndefined();
      expect(pdfText((await r.deliveryNoteFile(lieferung.id)).pdf)).toContain("Zu Bestellbestätigung");
      const rechnung = await r.confirmationToInvoice(actor, id, heute);
      expect(rechnung.note).toContain(`Gemäß Bestellbestätigung ${document.number} vom 01.10.2026.`);
    });

    it("macht aus dem Lieferschein einen Leistungsnachweis mit Leistungsdatum, auch in Kopie, Korrektur und Rechnung", async () => {
      const { id } = await r.createFreeDeliveryNoteDraft(actor, heute, frei({ title: "Leistungsnachweis" }));
      expect(await r.getDeliveryNote(id)).toMatchObject({ status: "draft", title: "Leistungsnachweis" });
      // Ohne Angabe bleibt er, leer fällt er weg
      const entwurf = { ...frei(), issueDate: heute, deliveryDate: heute, note: "", deliveryAddress: null, recipient: null };
      await r.updateFreeDeliveryNoteDraft(actor, id, entwurf);
      expect((await r.getDeliveryNote(id))!.title).toBe("Leistungsnachweis");
      await r.updateFreeDeliveryNoteDraft(actor, id, { ...entwurf, title: "" });
      expect((await r.getDeliveryNote(id))!.title).toBeNull();
      await r.updateFreeDeliveryNoteDraft(actor, id, { ...entwurf, title: "Leistungsnachweis" });

      const document = await festgeschrieben(id);
      const datei = await r.deliveryNoteFile(id);
      expect(datei.filename).toBe(`Leistungsnachweis-${document.number}-Testfirma.pdf`);
      const text = pdfText(datei.pdf);
      expect(text).toMatch(/Leistungsnachweis\s+Lieferschein\s/);
      expect(text).toContain("Leistungsdatum");
      expect(text).not.toContain("Lieferdatum");
      expect((await portal.ladeBeleg({ kind: "lieferschein", id }))!.ansicht.titel).toBe("Leistungsnachweis");
      expect((await mail.belegMailDraft("lieferschein", id)).subject).toBe(`Leistungsnachweis ${document.number} von Testfirma`);
      expect((await r.getDeliveryNote((await r.lieferscheinKopieren(actor, id, heute)).id))!.title).toBe("Leistungsnachweis");

      const korrektur = await r.correctDeliveryNote(actor, id, heute);
      const neu = await festgeschrieben(korrektur.id);
      expect(neu).toMatchObject({ title: "Leistungsnachweis", replaces: { number: document.number, title: "Leistungsnachweis" } });
    });

    it("die Rechnung nennt den Tag der Lieferung, nicht den des Lieferscheins", async () => {
      const { id } = await r.createFreeDeliveryNoteDraft(actor, "2026-11-30", frei({ title: "Leistungsnachweis", deliveryDate: "2026-11-15" }));
      const { number, date } = await festgeschrieben(id);
      expect(date).toBe("2026-11-30");
      const rechnung = await r.deliveryNotesToInvoice(actor, [id], "2026-11-30");
      const zeile = `Leistungsnachweis ${number}, geliefert am 15.11.2026`;
      expect(pdfText((await r.invoiceDraftPdf(rechnung.id))!.pdf)!.replace(/\s+/g, " ")).toContain(zeile);
    });

    it("lehnt einen Titel ab, der nach Rechnung oder Gutschrift klingt, und ohne Titel bleibt alles beim Alten", async () => {
      for (const title of ["Vorabrechnung", "Honorarnote"]) await expect(bestaetige({ title })).rejects.toThrow("darf nicht wie eine Rechnung");
      await expect(r.createFreeDeliveryNoteDraft(actor, heute, frei({ title: "Gutschrift" }))).rejects.toThrow("darf nicht wie eine Rechnung");
      const { document } = await bestaetige({ title: "" });
      expect(document).not.toHaveProperty("title");
      const { id } = await r.createFreeDeliveryNoteDraft(actor, heute, frei());
      expect(await festgeschrieben(id)).not.toHaveProperty("title");
      expect(pdfText((await r.deliveryNoteFile(id)).pdf)).toContain("Lieferdatum");
    });
  });

  it("„Lieferdatum“ einer direkt geschriebenen Auftragsbestätigung geht in Kopie und Rechnung mit", async () => {
    const { id, document } = await bestaetige({ dateKind: "lieferung", serviceFrom: "2026-10-05", serviceTo: "2026-10-09" });
    expect(document.dateKind).toBe("lieferung");
    expect(pdfText((await r.loadOrderConfirmationPdf(id))!.pdf)).toContain("Lieferzeitraum");
    expect((await r.bestaetigungsvorlage(id)).dateKind).toBe("lieferung");
    const { rechnungsangaben } = await import("../belegangaben.ts");
    const { db } = await import("../../../db/index.ts");
    expect((await rechnungsangaben(db, (await r.confirmationToInvoice(actor, id, heute)).id)).dateKind).toBe("lieferung");
    expect((await bestaetige({ serviceFrom: "2026-10-05" })).document).not.toHaveProperty("dateKind");
    // „Wie Rechnungsdatum“ hat auf einer Bestätigung keinen Sinn
    await expect(bestaetige({ dateKind: "rechnungsdatum" })).rejects.toThrow();
  });

  describe("Markenprofil", () => {
    const profil = (name: string) =>
      stamm.markenprofilAnlegen(actor, {
        name,
        brand: name,
        email: "",
        phone: "",
        website: "",
        bankverbindungId: null,
        defaultKost1Id: null,
        defaultKost2Id: null,
      });
    const text = (standardFuer: "auftragsbestaetigung" | "lieferschein", inhalt: string, letterheadProfileId: string | null) =>
      stamm.createTextBlock(actor, { name: inhalt, kind: "kopf", text: inhalt, contactId: null, standardFuer, letterheadProfileId });
    let standard: string;
    let studio: string;

    beforeEach(async () => {
      studio = await profil("Studio");
      standard = (await stamm.listMarkenprofile()).find((p) => p.isDefault)!.id;
      await text("auftragsbestaetigung", "Hallo aus dem Studio", studio);
      await text("lieferschein", "Studio liefert", studio);
    });

    it("gilt ab der direkten Auftragsbestätigung für Kopie, Lieferschein und Rechnung; ohne Angabe das des Kunden", async () => {
      expect((await bestaetige()).document.seller.profil?.id).toBe(standard);
      const { id, document } = await bestaetige({ letterheadProfileId: studio });
      expect(document).toMatchObject({ intro: "Hallo aus dem Studio", seller: { marke: "Studio", profil: { id: studio } } });
      expect((await r.bestaetigungsvorlage(id)).letterheadProfileId).toBe(studio);
      const entwurf = await r.createDeliveryNoteDraft(actor, id, heute);
      expect(await r.getDeliveryNote(entwurf.id)).toMatchObject({ intro: "Studio liefert", letterheadProfileId: studio });
      expect((await festgeschrieben(entwurf.id)).seller.profil?.id).toBe(studio);
      expect((await r.confirmationToInvoice(actor, id, heute)).letterheadProfileId).toBe(studio);

      await sql`update contacts set letterhead_profile_id = ${studio} where id = ${contactId}`;
      expect((await bestaetige()).document.seller.profil?.id).toBe(studio);
      expect((await bestaetige({ letterheadProfileId: null })).document.seller.profil?.id).toBe(standard);
      await expect(bestaetige({ letterheadProfileId: crypto.randomUUID() })).rejects.toThrow("gibt es nicht mehr");
    });

    it("gilt am freien Lieferschein bis in Korrektur, Kopie und Rechnung und wechselt ohne Angabe mit dem Kunden", async () => {
      const { id } = await r.createFreeDeliveryNoteDraft(actor, heute, frei({ letterheadProfileId: studio }));
      const entwurf = { ...frei(), issueDate: heute, deliveryDate: heute, note: "", deliveryAddress: null, recipient: null };
      await r.updateFreeDeliveryNoteDraft(actor, id, entwurf);
      expect(await r.getDeliveryNote(id)).toMatchObject({ intro: "Studio liefert", letterheadProfileId: studio });
      expect((await festgeschrieben(id)).seller).toMatchObject({ marke: "Studio", profil: { id: studio } });
      expect((await r.getDeliveryNote((await r.lieferscheinKopieren(actor, id, heute)).id))!.letterheadProfileId).toBe(studio);
      const korrektur = await r.correctDeliveryNote(actor, id, heute);
      expect((await festgeschrieben(korrektur.id)).seller.profil?.id).toBe(studio);
      expect((await r.deliveryNotesToInvoice(actor, [korrektur.id], heute)).letterheadProfileId).toBe(studio);

      const anderer = await r.createFreeDeliveryNoteDraft(actor, heute, {
        recipient: { name: "Laden", strasse: "Weg 1", plz: "10115", ort: "Berlin", land: "DE" },
      });
      expect((await r.getDeliveryNote(anderer.id))!.letterheadProfileId).toBeNull();
      await sql`update contacts set letterhead_profile_id = ${studio} where id = ${contactId}`;
      await r.updateFreeDeliveryNoteDraft(actor, anderer.id, entwurf);
      expect((await r.getDeliveryNote(anderer.id))!.letterheadProfileId).toBe(studio);
    });
  });
});
