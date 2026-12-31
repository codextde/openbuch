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
      expect(pdfText(datei.pdf)).toContain("Bestellbestätigung");
      expect((await portal.ladeBeleg({ kind: "auftragsbestaetigung", id }))!.ansicht.titel).toBe("Bestellbestätigung");
      expect((await mail.belegMailDraft("bestaetigung", id)).subject).toBe(`Bestellbestätigung ${document.number} von Testfirma`);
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
      expect(text).toContain("Leistungsnachweis");
      expect(text).toContain("Leistungsdatum");
      expect(text).not.toContain("Lieferdatum");
      expect((await portal.ladeBeleg({ kind: "lieferschein", id }))!.ansicht.titel).toBe("Leistungsnachweis");
      expect((await mail.belegMailDraft("lieferschein", id)).subject).toBe(`Leistungsnachweis ${document.number} von Testfirma`);
      expect((await r.getDeliveryNote((await r.lieferscheinKopieren(actor, id, heute)).id))!.title).toBe("Leistungsnachweis");

      const korrektur = await r.correctDeliveryNote(actor, id, heute);
      const neu = await festgeschrieben(korrektur.id);
      expect(neu).toMatchObject({ title: "Leistungsnachweis", replaces: { number: document.number, title: "Leistungsnachweis" } });
      const rechnung = await r.deliveryNotesToInvoice(actor, [korrektur.id], heute);
      const pdf = (await r.invoiceDraftPdf(rechnung.id))!;
      expect(pdfText(pdf.pdf)).toContain(`Leistungsnachweis ${neu.number} vom 01.10.2026`);
    });

    it("lehnt einen Titel ab, der nach Rechnung oder Gutschrift klingt, und ohne Titel bleibt alles beim Alten", async () => {
      await expect(bestaetige({ title: "Vorabrechnung" })).rejects.toThrow("darf nicht wie eine Rechnung");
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
});
