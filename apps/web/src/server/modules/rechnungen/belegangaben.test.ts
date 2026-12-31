import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { StoredConfirmation } from "../../db/schema.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Zahlungsbedingungen, Titel, Datumsart, QR-Codes und Standardtexte auf dem Weg vom Angebot bis zur Rechnung */

describe.skipIf(!testDatabaseUrl)("Angaben neben dem Beleg (Postgres)", () => {
  let r: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let stamm: typeof import("../stammdaten/index.ts");
  let stand: typeof import("./umsatzgrenze.ts").OHNE_UMSATZSTAND;
  let db: typeof import("../../db/index.ts").db;
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-01";
  let contactId: string;

  const line = (extra = {}) => ({ description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice: 100_000, taxRate: 1900 as const, ...extra });
  const angebot = (extra = {}) => ({
    ...{ contactId, issueDate: heute, validUntil: "2026-10-31", serviceFrom: null, serviceTo: null, note: "", lines: [line()] },
    ...extra,
  });
  const rechnung = (extra = {}) => ({
    ...{ contactId, issueDate: heute, serviceFrom: heute, serviceTo: null, paymentTermDays: 14, format: "zugferd" as const, note: "", lines: [line()] },
    ...extra,
  });
  const bedingung = (extra = {}) => ({
    name: "30 Tage, 8 Tage 2 %",
    paymentTermDays: 30,
    skonto: [{ days: 8, percent: 200 }],
    textDe: "",
    textEn: "",
    ...extra,
  });
  const kontakt = (extra = {}) => ({
    ...{ kundennummer: "", name: "Nordwerk GmbH", strasse: "Hafenstraße 5", plz: "20457", ort: "Hamburg", land: "DE", email: "", ustId: "", leitwegId: "" },
    ...{ defaultFormat: null, isCustomer: true, ...extra },
  });
  /** Wie die Serverfunktion: erst das Schema, dann das Modul */
  const bestaetige = async (input: object, wahl: object = {}) => {
    const key = { id: crypto.randomUUID(), ...wahl };
    const { confirmation } = await r.createOrderConfirmation(actor, r.orderConfirmationInputSchema.parse(input), "2099-01-01", key);
    const [row] = await sql<{ id: string; document: StoredConfirmation }[]>`select id, document from order_confirmations where id = ${confirmation.id}`;
    return row!;
  };
  const angaben = (id: string) => r.rechnungsangaben(db, id);
  const detail = async (id: string) => (await r.getInvoice(id))!.invoice;

  beforeAll(async () => {
    sql = await setupTestDb();
    r = await import("./index.ts");
    quotes = await import("./quotes.ts");
    stamm = await import("../stammdaten/index.ts");
    ({ OHNE_UMSATZSTAND: stand } = await import("./umsatzgrenze.ts"));
    ({ db } = await import("../../db/index.ts"));
  }, 240_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate delivery_note_drafts, delivery_notes, order_confirmations, recurring_invoices, quote_lines, quotes, quote_number_counters, journal_lines,
      journal_entries, invoice_lines, invoices, invoice_number_counters, service_entries, text_blocks, contact_versions, contacts, openbuch_payment_terms,
      company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    contactId = (await stamm.createContact(actor, kontakt())).id;
  });

  describe("Bibliothek der Zahlungsbedingungen", () => {
    it("der Standard schreibt Zahlungsziel und Skonto in die Firmendaten; wer sie dort ändert, löst ihn", async () => {
      const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung());
      await stamm.setzeStandardbedingung(actor, term.id);
      expect(await stamm.loadCompany()).toMatchObject({ paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }] });
      expect((await stamm.bedingungFuerKunden(db, contactId))?.name).toBe(term.name);
      await sql`update company set payment_term_days = 10`;
      expect(await stamm.bedingungFuerKunden(db, contactId)).toBeNull();
    });

    it("eine Änderung zieht Kontakte mit; ein eigenes Zahlungsziel am Kontakt löst die Wahl", async () => {
      const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung());
      await sql`update contacts set payment_term_days = 30, skonto = ${JSON.stringify([{ days: 8, percent: 200 }])}::text::jsonb where id = ${contactId}`;
      await stamm.speichereKontaktVorgaben(actor, contactId, { paymentTermId: term.id, priceMode: "brutto", noGiroCode: false, noPaymentLink: false });
      await stamm.speichereZahlungsbedingung(actor, term.id, bedingung({ paymentTermDays: 45 }));
      expect((await stamm.getContact(contactId))!.contact.paymentTermDays).toBe(45);
      expect((await stamm.kontaktVorgaben(db, contactId)).paymentTermId).toBe(term.id);
      expect((await stamm.kontaktVorgaben(db, contactId)).priceMode).toBe("brutto");
      await stamm.updateContact(actor, contactId, { ...kontakt(), paymentTermDays: 7, skonto: [] });
      expect(await stamm.kontaktVorgaben(db, contactId)).toMatchObject({ paymentTermId: null, priceMode: "brutto" });
    });

    it("Namen sind unter den aktiven einmalig; Archivieren lässt Kontakten Ziel und Skonto", async () => {
      const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung());
      await expect(stamm.speichereZahlungsbedingung(actor, null, bedingung({ name: ` ${term.name.toUpperCase()}` }))).rejects.toThrow("gibt es schon");
      await sql`update contacts set payment_term_days = 30, skonto = ${JSON.stringify([{ days: 8, percent: 200 }])}::text::jsonb where id = ${contactId}`;
      await stamm.speichereKontaktVorgaben(actor, contactId, { paymentTermId: term.id, priceMode: null, noGiroCode: false, noPaymentLink: false });
      await stamm.archiviereZahlungsbedingung(actor, term.id, true);
      expect((await stamm.kontaktVorgaben(db, contactId)).paymentTermId).toBeNull();
      expect((await stamm.getContact(contactId))!.contact.paymentTermDays).toBe(30);
      expect((await stamm.speichereZahlungsbedingung(actor, null, bedingung())).name).toBe(term.name);
    });
  });

  describe("Rechnung", () => {
    it("nimmt ohne Angabe die Vorgabe, hält eine Kopie und lässt sie los, wenn das Ziel abweicht", async () => {
      const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung());
      await stamm.setzeStandardbedingung(actor, term.id);
      const skonto = [{ days: 8, percent: 200 }];
      const { id } = await r.createDraft(actor, rechnung({ paymentTermDays: 30, skonto }));
      expect((await angaben(id)).paymentTerm).toMatchObject({ id: term.id, name: term.name });
      await stamm.speichereZahlungsbedingung(actor, term.id, bedingung({ name: "Neuer Name", paymentTermDays: 60 }));
      await r.updateDraft(actor, id, rechnung({ paymentTermDays: 30, skonto }));
      expect((await angaben(id)).paymentTerm?.name).toBe(term.name);
      await r.updateDraft(actor, id, rechnung({ paymentTermDays: 7, skonto: [] }));
      expect((await angaben(id)).paymentTerm).toBeNull();
    });

    it("Titel und Datumsart sind nach dem Festschreiben gesperrt", async () => {
      const { id } = await r.createDraft(actor, rechnung({ serviceFrom: null, extras: { title: "Honorarnote", dateKind: "rechnungsdatum" } }));
      const fertig = await r.finalizeInvoice(actor, id, stand);
      expect(fertig.status).toBe("final");
      expect(await angaben(id)).toMatchObject({ title: "Honorarnote", dateKind: "rechnungsdatum" });
      await expect(sql`update openbuch_invoice_extras set title = 'Rechnung' where id = ${id}`).rejects.toThrow("festgeschrieben");
      await expect(sql`delete from openbuch_invoice_extras where id = ${id}`).rejects.toThrow("festgeschrieben");
      const { id: ohne } = await r.createDraft(actor, rechnung());
      await r.finalizeInvoice(actor, ohne, stand);
      await expect(sql`insert into openbuch_invoice_extras (id, title) values (${ohne}, 'Nachgetragen')`).rejects.toThrow("festgeschrieben");
    });

    it("ein Titel, der nach Gutschrift klingt, kommt nicht durch die Eingabeprüfung", () => {
      expect(r.draftSchema.safeParse(rechnung({ extras: { title: "Gutschrift" } })).error?.issues[0]?.message).toContain("Gutschrift");
      expect(r.draftSchema.safeParse(rechnung({ extras: { title: "Honorarnote" } })).success).toBe(true);
    });

    it("merkt sich am Kunden, wenn jemand den GiroCode abschaltet, nicht aber eine Kopie", async () => {
      const extras = { paymentTerm: null, noGiroCode: true, noPaymentLink: false, title: null, dateKind: null };
      await r.mitGemerktenQrCodes(actor, null, { contactId, extras }, async () => null);
      expect(await stamm.kontaktVorgaben(db, contactId)).toMatchObject({ noGiroCode: true, noPaymentLink: false });
      const { id } = await r.createDraft(actor, rechnung());
      expect((await angaben(id)).noGiroCode).toBe(true);
    });

    it("merkt sich an der Laufkundschaft nichts, sie steht für viele Kunden", async () => {
      const { id } = await stamm.laufkundschaftFuerBeleg(actor);
      const extras = { paymentTerm: null, noGiroCode: true, noPaymentLink: false, title: null, dateKind: null };
      await r.mitGemerktenQrCodes(actor, null, { contactId: id, extras }, async () => null);
      expect((await stamm.kontaktVorgaben(db, id)).noGiroCode).toBe(false);
    });

    it("Storno und Korrektur bekommen ihre Standardtexte", async () => {
      for (const standardFuer of ["storno", "korrektur"] as const) {
        const text = {
          name: standardFuer,
          kind: "kopf" as const,
          text: `Einleitung ${standardFuer}`,
          contactId: null,
          standardFuer,
          letterheadProfileId: null,
        };
        await stamm.createTextBlock(actor, text);
      }
      const { id } = await r.createDraft(actor, rechnung());
      await r.finalizeInvoice(actor, id, stand);
      expect((await r.createCorrection(actor, id, heute)).intro).toBe("Einleitung korrektur");
      const { id: zweite } = await r.createDraft(actor, rechnung());
      await r.finalizeInvoice(actor, zweite, stand);
      expect((await r.cancelInvoice(actor, zweite, heute)).intro).toBe("Einleitung storno");
    });
  });

  describe("Angebot, Auftragsbestätigung, Rechnung", () => {
    const text = (standardFuer: "angebot" | "rechnung" | "auftragsbestaetigung", inhalt: string, kind: "kopf" | "fuss" = "kopf") =>
      stamm.createTextBlock(actor, { name: `${standardFuer} ${kind}`, kind, text: inhalt, contactId: null, standardFuer, letterheadProfileId: null });
    const festgeschrieben = async (extra = {}) => quotes.finalizeQuote(actor, (await r.createQuoteDraft(actor, angebot(extra))).id);

    it("Bedingung und Datumsart gehen in die Rechnung über, der Titel nicht", async () => {
      const paymentTerm = { id: null, ...bedingung() };
      const quote = await festgeschrieben({ extras: { paymentTerm, title: "Kostenvoranschlag", dateKind: "lieferung" } });
      expect(quote.number).toBeTruthy();
      expect((await quotes.loadQuotePdf(quote.id))?.filename).toBe(`Kostenvoranschlag-${quote.number}-Testfirma.pdf`);
      const invoice = await quotes.quoteToInvoice(actor, quote.id, heute);
      expect(invoice).toMatchObject({ paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }] });
      expect(await angaben(invoice.id)).toMatchObject({ paymentTerm: { name: paymentTerm.name }, dateKind: "lieferung", title: null });
    });

    it("die Auftragsbestätigung druckt die Bedingung des Angebots und gibt sie weiter", async () => {
      const quote = await festgeschrieben({ extras: { paymentTerm: { id: null, ...bedingung({ skonto: [], paymentTermDays: 21 }) } } });
      await r.setQuoteDecision(actor, quote.id, "angenommen");
      const confirmation = await bestaetige({ quoteId: quote.id, issueDate: "2099-01-01" });
      expect(confirmation.document.paymentTerms).toBe("Zahlungsbedingungen: Zahlbar innerhalb von 21 Tagen nach Rechnungsdatum.");
      const invoice = await r.confirmationToInvoice(actor, confirmation.id, heute);
      expect(invoice.paymentTermDays).toBe(21);
      expect((await angaben(invoice.id)).paymentTerm?.paymentTermDays).toBe(21);
    });

    it("ohne eigene Bedingung nimmt die direkte Bestätigung die des Kunden, und die Auswahl geht vor", async () => {
      const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung({ skonto: [], paymentTermDays: 14 }));
      await stamm.setzeStandardbedingung(actor, term.id);
      const direkt = { contactId, issueDate: heute, lines: [line()] };
      expect((await bestaetige(direkt)).document.paymentTerm?.id).toBe(term.id);
      expect((await bestaetige(direkt, { paymentTerm: null })).document.paymentTerm).toBeUndefined();
    });

    it("ein unveränderter Standardtext wird durch den der Rechnung ersetzt, ein eigener bleibt", async () => {
      await text("angebot", "Gern bieten wir an:");
      await text("rechnung", "Wir berechnen:");
      await text("rechnung", "Danke für den Auftrag.", "fuss");
      const standard = await quotes.quoteToInvoice(actor, (await festgeschrieben({ intro: "Gern bieten wir an:" })).id, heute);
      expect(standard.intro).toBe("Wir berechnen:");
      expect(standard.note).toMatch(/^.*AN-.*\n\nDanke für den Auftrag\.$/);
      const eigener = await quotes.quoteToInvoice(actor, (await festgeschrieben({ intro: "Wie besprochen:" })).id, heute);
      expect(eigener.intro).toBe("Wie besprochen:");
    });

    it("hat die Rechnung keinen Standardtext, bleibt die Einleitung des Angebots", async () => {
      await text("angebot", "Gern bieten wir an:");
      expect((await quotes.quoteToInvoice(actor, (await festgeschrieben({ intro: "Gern bieten wir an:" })).id, heute)).intro).toBe("Gern bieten wir an:");
    });
  });

  it("die wiederkehrende Rechnung trägt Bedingung und Titel in jede Rechnung", async () => {
    const vorlage = await r.createRecurring(actor, {
      ...{ name: "Wartung", active: true, contactId, format: "zugferd", paymentTermDays: 30, note: "", taxTreatment: "regulaer", exemptionReason: "" },
      ...{ lines: [line()], recurrence: "P1M", nextDate: heute, endDate: null, servicePeriod: "laufend", mode: "entwurf", sendByMail: false },
      extras: { paymentTerm: { id: null, ...bedingung() }, noGiroCode: false, noPaymentLink: false, title: "Beitragsrechnung" },
    });
    expect(await r.vorlagenangaben(db, vorlage.id)).toMatchObject({ title: "Beitragsrechnung", paymentTerm: { paymentTermDays: 30 } });
    await r.runDueRecurring(heute, stand);
    const [neu] = await sql<{ id: string }[]>`select id from invoices`;
    expect(await detail(neu!.id)).toMatchObject({ paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }] });
    expect(await angaben(neu!.id)).toMatchObject({ title: "Beitragsrechnung", paymentTerm: { name: bedingung().name } });
  });

  it("der Lieferschein bekommt die Standardeinleitung; ohne Angabe bleibt sie beim Speichern", async () => {
    await stamm.createTextBlock(actor, {
      name: "LS",
      kind: "kopf",
      text: "Wir liefern:",
      contactId: null,
      standardFuer: "lieferschein",
      letterheadProfileId: null,
    });
    const { id } = await r.createFreeDeliveryNoteDraft(actor, heute);
    const { lieferscheinangaben } = await import("../../db/openbuch/lieferscheine.ts");
    expect((await lieferscheinangaben(db, id)).intro).toBe("Wir liefern:");
    const lines = [{ description: "Funkmelder", quantity: 1000, unit: "Stk." }];
    const entwurf = { issueDate: heute, deliveryDate: heute, note: "", deliveryAddress: null, contactId, recipient: null, lines };
    await r.updateFreeDeliveryNoteDraft(actor, id, entwurf);
    expect((await lieferscheinangaben(db, id)).intro).toBe("Wir liefern:");
    await r.updateFreeDeliveryNoteDraft(actor, id, { ...entwurf, intro: "Heute für Sie:" });
    await r.finalizeDeliveryNote(actor, id);
    const [fertig] = await sql<{ document: { intro?: string } }[]>`select document from delivery_notes where id = ${id}`;
    expect(fertig!.document.intro).toBe("Heute für Sie:");
  });

  it("nennt offene Vorgänge eines Kunden, bis sie berechnet sind", async () => {
    const einfach = await quotes.finalizeQuote(actor, (await r.createQuoteDraft(actor, angebot())).id);
    const mitWahl = await quotes.finalizeQuote(actor, (await r.createQuoteDraft(actor, angebot({ lines: [line(), line({ kind: "optional" })] }))).id);
    const offen = await r.offeneAngebote(contactId, heute);
    expect(offen.map(({ id, ohneWahl }) => [id, ohneWahl]).sort()).toEqual(
      [
        [einfach.id, true],
        [mitWahl.id, false],
      ].sort(),
    );
    const confirmation = await bestaetige({ contactId, issueDate: heute, lines: [line({ quantity: 2000 })] });
    expect(await r.offeneBestaetigungen(contactId)).toMatchObject([{ id: confirmation.id, teilweise: false }]);
    await r.confirmationToInvoice(actor, confirmation.id, heute, { quantities: [{ position: 1, quantity: 1000 }] });
    expect(await r.offeneBestaetigungen(contactId)).toMatchObject([{ teilweise: true }]);
    await r.confirmationToInvoice(actor, confirmation.id, heute);
    expect(await r.offeneBestaetigungen(contactId)).toEqual([]);
    const rechnungDazu = await quotes.quoteToInvoice(actor, einfach.id, heute);
    expect((await r.offeneAngebote(contactId, heute)).map(({ id }) => id)).toEqual([mitWahl.id]);
    await r.finalizeInvoice(actor, rechnungDazu.id, stand);
    await r.cancelInvoice(actor, rechnungDazu.id, heute);
    expect((await r.offeneAngebote(contactId, heute)).map(({ id }) => id).sort()).toEqual([einfach.id, mitWahl.id].sort());
  });

  it("beim Zusammenführen bekommt der bleibende Kontakt fehlende Vorgaben und die offenen Vorgänge des anderen", async () => {
    const term = await stamm.speichereZahlungsbedingung(actor, null, bedingung());
    await stamm.updateContact(actor, contactId, { ...kontakt(), paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }] });
    await stamm.speichereKontaktVorgaben(actor, contactId, { paymentTermId: term.id, priceMode: "brutto", noGiroCode: true, noPaymentLink: false });
    const confirmation = await bestaetige({ contactId, issueDate: heute, lines: [line()] });
    const { id: ziel } = await stamm.createContact(actor, kontakt({ name: "Nordwerk Software GmbH" }));
    await stamm.kontakteZusammenfuehren(actor, { ziel, quelle: contactId });
    expect(await stamm.kontaktVorgaben(db, ziel)).toEqual({ paymentTermId: term.id, priceMode: "brutto", noGiroCode: true, noPaymentLink: false });
    expect(await r.offeneBestaetigungen(ziel)).toMatchObject([{ id: confirmation.id }]);
  });
});
