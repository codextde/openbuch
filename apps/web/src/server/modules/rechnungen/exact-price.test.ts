import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfText } from "./test-pdf-text.ts";

// Einzelpreise mit bis zu vier Nachkommastellen auf jedem Weg eines Belegs; versiegelte Positionen behalten ihren Preis in Cent
describe.skipIf(!testDatabaseUrl)("Genaue Einzelpreise (Postgres)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let orders: typeof import("./order-confirmations.ts");
  let recurring: typeof import("./recurring.ts");
  let articles: typeof import("../stammdaten/articles.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let integrity: typeof import("../auswertungen/integrity.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    orders = await import("./order-confirmations.ts");
    recurring = await import("./recurring.ts");
    articles = await import("../stammdaten/articles.ts");
    contacts = await import("../stammdaten/contacts.ts");
    integrity = await import("../auswertungen/integrity.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices, recurring_invoices,
      invoice_number_counters, order_confirmations, articles, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Stadtwerke Beispiel GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "kunde@example.com",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = contact.id;
  });

  // 12.500 Klicks zu 0,0185 € = 231,25 €; 341,2 kWh zu 0,3214 € = 109,66 €
  const klicks = { description: "Klicks", quantity: 12_500_000, unit: "Stk." as const, unitPrice: 2, unitPriceExact: 185, taxRate: 1900 as const };
  const strom = { description: "Strom", quantity: 341_200, unit: "Stk." as const, unitPrice: 32, unitPriceExact: 3214, taxRate: 1900 as const };
  const stunde = { description: "Einrichtung", quantity: 1000, unit: "Std." as const, unitPrice: 9500, taxRate: 1900 as const };
  const kopf = { issueDate: "2026-11-02", serviceFrom: null, serviceTo: null, note: "" };
  const rechnung = (lines: object[] = [klicks, strom, stunde], extra = {}) =>
    invoices.createDraft(actor, { ...kopf, contactId, paymentTermDays: 14, format: "zugferd", lines: lines as never, ...extra });
  const angebot = () => invoices.createQuoteDraft(actor, { ...kopf, contactId, validUntil: "2026-11-30", intro: "", lines: [klicks, strom, stunde] });
  const NETTO = 23_125 + 10_966 + 9500;
  const preise = async (id: string) => (await invoices.getInvoice(id))!.lines.map((line) => [line.unitPrice, line.unitPriceExact]);
  const GENAU = [
    [2, 185],
    [32, 3214],
    [9500, null],
  ];

  it("Rechnung: Summe, PDF, XML und Siegel; danach ist auch der genaue Preis fest", async () => {
    const draft = await rechnung();
    expect(draft.net).toBe(NETTO);
    expect(await preise(draft.id)).toEqual(GENAU);
    const final = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    expect(final.net).toBe(NETTO);
    // BT-146 mit allen Stellen, BT-131 auf Cent
    expect(final.xml).toMatch(/<ram:ChargeAmount>0\.0185<\/ram:ChargeAmount>/);
    expect(final.xml).toMatch(/<ram:ChargeAmount>0\.3214<\/ram:ChargeAmount>/);
    expect(final.xml).toMatch(/<ram:ChargeAmount>95\.00<\/ram:ChargeAmount>/);
    expect(final.xml).toMatch(/<ram:LineTotalAmount>231\.25<\/ram:LineTotalAmount>/);
    const text = pdfText(final.pdf!);
    if (text !== null) expect(text.replace(/\u00a0|\u202f/g, " ")).toContain("0,0185 €");

    const [line] = await sql`select l.id from invoice_lines l where l.invoice_id = ${final.id} and l.position = 1`;
    await expect(sql`update openbuch_invoice_line_extras set unit_price_exact = 150 where id = ${line!.id}`).rejects.toThrow(/festgeschrieben/);
    await expect(sql`delete from openbuch_invoice_line_extras where id = ${line!.id}`).rejects.toThrow(/festgeschrieben/);
    expect((await integrity.checkIntegrity("2026-11-03")).problems).toEqual([]);
  }, 60_000);

  it("ohne feinen Preis bleibt alles wie bisher, auch ohne Zeile neben der Position", async () => {
    await invoices.finalizeInvoice(actor, (await rechnung([stunde])).id, kleinunternehmerStand);
    expect(await sql`select 1 from openbuch_invoice_line_extras`).toHaveLength(0);
  }, 60_000);

  it("lehnt einen genauen Preis ab, der nicht zum Preis in Cent passt", async () => {
    expect(invoices.draftSchema.safeParse({ ...kopf, contactId, paymentTermDays: 14, format: "zugferd", lines: [{ ...klicks, unitPrice: 3 }] }).success).toBe(
      false,
    );
    const draft = await rechnung([stunde]);
    const [line] = await sql`select id from invoice_lines where invoice_id = ${draft.id}`;
    await expect(sql`insert into openbuch_invoice_line_extras (id, unit_price_exact) values (${line!.id}, 185)`).rejects.toThrow(/passt nicht/);
  });

  it("Storno, Korrektur und Kopie übernehmen den genauen Preis", async () => {
    const final = await invoices.finalizeInvoice(actor, (await rechnung()).id, kleinunternehmerStand);
    const minus = GENAU.map(([cents, exact]) => [-cents!, exact === null ? null : -exact!]);
    const correction = await invoices.createCorrection(actor, final.id, "2026-11-05");
    expect(await preise(correction.id)).toEqual(minus);
    await invoices.deleteDraft(actor, correction.id);
    expect(await sql`select 1 from openbuch_invoice_line_extras`).toHaveLength(2);
    expect(await preise((await invoices.copyInvoice(actor, final.id, "2026-11-05")).id)).toEqual(GENAU);
    const storno = await invoices.cancelInvoice(actor, final.id, "2026-11-05");
    expect(await preise(storno.id)).toEqual(minus);
    expect(storno.net).toBe(-NETTO);
    expect(storno.xml).toMatch(/<ram:ChargeAmount>0\.0185<\/ram:ChargeAmount>/);
  }, 90_000);

  it("Angebot, Auftragsbestätigung und Rechnung daraus rechnen mit demselben Preis", async () => {
    const quote = await quotes.finalizeQuote(actor, (await angebot()).id);
    expect(quote.net).toBe(NETTO);
    const [line] = await sql`select l.id from quote_lines l where l.quote_id = ${quote.id} and l.position = 1`;
    await expect(sql`update openbuch_quote_line_extras set unit_price_exact = 150 where id = ${line!.id}`).rejects.toThrow(/festgeschrieben/);
    const copy = await quotes.copyQuote(actor, quote.id, "2026-11-03");
    expect((await invoices.getQuote(copy.id))!.lines.map((l) => [l.unitPrice, l.unitPriceExact])).toEqual(GENAU);
    await invoices.setQuoteDecision(actor, quote.id, "angenommen");
    const { confirmation } = await orders.createOrderConfirmation(
      actor,
      orders.orderConfirmationInputSchema.parse({ quoteId: quote.id, issueDate: "2029-01-01" }),
      "2029-01-01",
      { id: crypto.randomUUID() },
    );
    const [stored] = await sql`select document from order_confirmations where id = ${confirmation.id}`;
    expect(stored!.document.totals.net).toBe(NETTO);
    expect(stored!.document.lines[0]).toMatchObject({ unitPrice: 2, unitPriceExact: 185 });
    const invoice = await invoices.confirmationToInvoice(actor, confirmation.id, "2029-01-02");
    expect(await preise(invoice.id)).toEqual(GENAU);
    expect(invoice.net).toBe(NETTO);
  }, 90_000);

  it("wiederkehrende Rechnung", async () => {
    await recurring.createRecurring(actor, {
      name: "Klicks",
      active: true,
      contactId,
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      lines: [klicks, strom, stunde],
      recurrence: "P1M",
      nextDate: "2026-10-31",
      endDate: "2026-10-31",
      servicePeriod: "laufend",
      mode: "entwurf",
    });
    await recurring.runDueRecurring("2026-11-02", kleinunternehmerStand);
    const [invoice] = await sql`select id, net from invoices`;
    expect(await preise(invoice!.id)).toEqual(GENAU);
    expect(invoice!.net).toBe(NETTO);
  });

  it("Position merkt sich ihren Artikel, ein gelöschter fällt weg; die Kopie kennt ihn auch", async () => {
    const article = await articles.createArticle(actor, { ...klicks, detail: "" });
    const articleState = { price: 185, priceIncludesTax: false, description: "Klicks", detail: "" };
    const draft = await rechnung([
      { ...klicks, articleId: article.id, articleState },
      { ...stunde, articleId: "00000000-0000-4000-8000-000000000000", articleState },
    ]);
    const gemerkt = async (id: string) => (await invoices.getInvoice(id))!.lines.map((l) => [l.articleId, l.articleState]);
    expect(await gemerkt(draft.id)).toEqual([
      [article.id, articleState],
      [null, null],
    ]);
    const copy = await invoices.copyInvoice(actor, (await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand)).id, "2026-11-05");
    expect((await gemerkt(copy.id))[0]).toEqual([article.id, articleState]);
  });

  it("Auftragsbestätigung und Lieferschein tragen Artikel und GTIN in die Rechnung; Storno und Korrektur nennen die der Rechnung", async () => {
    const [ALT, NEU] = ["4006381333931", "4006381333948"];
    const article = await articles.createArticle(actor, { ...stunde, detail: "", gtin: ALT });
    const input = orders.directConfirmationSchema.parse({ contactId, issueDate: "2026-11-02", lines: [{ ...stunde, quantity: 3000, articleId: article.id }] });
    const { confirmation } = await orders.createOrderConfirmation(actor, input, "2026-11-02", { id: crypto.randomUUID() });
    await articles.patchArticle(actor, article.id, { gtin: NEU });
    const lieferung = await invoices.createDeliveryNoteDraft(actor, confirmation.id, "2026-11-03", {
      ...{ deliveryDate: "2026-11-03", lines: [{ position: 1, quantity: 1000 }] },
    } as never);
    const lieferschein = await invoices.finalizeDeliveryNote(actor, lieferung.id);
    const bezug = async (id: string) => (await invoices.getInvoice(id))!.lines.map((line) => [line.articleId, line.gtin]);
    const ausLieferschein = await invoices.deliveryNotesToInvoice(actor, [lieferschein.id], "2026-11-04");
    const ausBestaetigung = await invoices.confirmationToInvoice(actor, confirmation.id, "2026-11-04", { quantities: [{ position: 1, quantity: 2000 }] });
    for (const { id } of [ausLieferschein, ausBestaetigung]) expect(await bezug(id)).toEqual([[article.id, ALT]]);

    const final = await invoices.finalizeInvoice(actor, ausBestaetigung.id, kleinunternehmerStand);
    const korrektur = await invoices.createCorrection(actor, final.id, "2026-11-05");
    expect(await bezug(korrektur.id)).toEqual([[article.id, ALT]]);
    await invoices.deleteDraft(actor, korrektur.id);
    const storno = await invoices.cancelInvoice(actor, final.id, "2026-11-05");
    expect(storno.xml).toContain(`<ram:GlobalID schemeID="0160">${ALT}</ram:GlobalID>`);
    expect(storno.xml).not.toContain(NEU);
  }, 90_000);

  describe("Artikel", () => {
    const eingabe = { description: "Klicks", unit: "Stk.", unitPrice: 2, unitPriceExact: 185, taxRate: 1900 as const };

    it("speichert den genauen Preis und verwirft ihn, wenn nur der in Cent kommt", async () => {
      const article = await articles.createArticle(actor, eingabe);
      expect(article).toMatchObject({ unitPrice: 2, unitPriceExact: 185 });
      expect((await articles.listArticles())[0]).toMatchObject({ unitPrice: 2, unitPriceExact: 185 });
      expect(await articles.patchArticle(actor, article.id, { unitPriceExact: 12_345 })).toMatchObject({ unitPrice: 123, unitPriceExact: 12_345 });
      expect(await articles.patchArticle(actor, article.id, { note: "neu" })).toMatchObject({ unitPrice: 123, unitPriceExact: 12_345 });
      expect(await articles.patchArticle(actor, article.id, { unitPrice: 123 })).toMatchObject({ unitPrice: 123, unitPriceExact: null });
      await expect(articles.patchArticle(actor, article.id, { unitPrice: 5, unitPriceExact: 185 })).rejects.toThrow(/passt nicht/);
      // Haben kennt die Spalte nicht: Schreibt es nur den Preis in Cent, gilt der alte genaue nicht weiter
      await articles.patchArticle(actor, article.id, { unitPriceExact: 185 });
      await sql`update articles set unit_price = 300 where id = ${article.id}`;
      expect(await articles.getArticle(article.id)).toMatchObject({ unitPrice: 300, unitPriceExact: null });
    });

    it("vergleicht einen Kundenrabatt mit dem genauen Preis", async () => {
      const zuHoch = [{ contactId, discount: { kind: "betrag" as const, value: 2 } }];
      await expect(articles.createArticle(actor, eingabe, zuHoch)).rejects.toThrow(/höher als der Einzelpreis/);
      expect(await articles.createArticle(actor, { ...eingabe, unitPrice: 2, unitPriceExact: 210 }, zuHoch)).toMatchObject({ unitPriceExact: 210 });
    });
  });
});
