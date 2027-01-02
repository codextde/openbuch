import { readCsvTable, suggestMapping, ARTICLE_FIELDS } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Artikelnummer, Art, GTIN, Einkaufspreis, Löschen und der Weg über die CSV-Datei hin und zurück */

describe.skipIf(!testDatabaseUrl)("Artikelstamm (Postgres)", () => {
  let stamm: typeof import("./index.ts");
  let r: typeof import("../rechnungen/index.ts");
  let db: typeof import("../../db/index.ts").db;
  let sql: postgres.Sql;
  const actor = "test-user";
  const artikel = (extra = {}) => ({ description: "Schraube", unit: "Stk.", unitPrice: 100, taxRate: 1900 as const, ...extra });
  const position = (extra = {}) => ({ description: "Schraube", quantity: 1000, unit: "Stk." as const, unitPrice: 100, taxRate: 1900 as const, ...extra });
  const entwurf = async (lines: object[]) => {
    const [kunde] =
      await sql`insert into contacts (name, is_customer, strasse, plz, ort) values ('Kunde GmbH', true, 'Weg 1', '20457', 'Hamburg') returning id`;
    return r.createDraft(actor, {
      ...{
        contactId: String(kunde!.id),
        issueDate: "2026-10-01",
        serviceFrom: "2026-10-01",
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
      },
      lines: lines as never,
    });
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    stamm = await import("./index.ts");
    r = await import("../rechnungen/index.ts");
    ({ db } = await import("../../db/index.ts"));
  }, 240_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate article_discounts, service_entries, articles, delivery_note_drafts, delivery_notes, order_confirmations, recurring_invoices, quote_lines, quotes,
      quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'DE02120300000000202051', 14)`;
  });

  it("vergibt eine Artikelnummer nur einmal, auch neben archivierten, und schlägt die nächste vor", async () => {
    expect(await stamm.vorschlagArtikelnummer()).toBeNull();
    const { id } = await stamm.createArticle(actor, artikel({ number: "S-009" }));
    await stamm.setArticleArchived(actor, id, true);
    await expect(stamm.createArticle(actor, artikel({ number: " s-009 " }))).rejects.toThrow("archivierten Artikel „Schraube“");
    expect(await stamm.vorschlagArtikelnummer()).toBe("S-010");
    const mutter = await stamm.createArticle(actor, artikel({ number: "S-010", description: "Mutter" }));
    await expect(stamm.patchArticle(actor, mutter.id, { number: "S-009" })).rejects.toThrow("steht schon");
    const gleichzeitig = await Promise.allSettled(["A", "B"].map((description) => stamm.createArticle(actor, artikel({ number: "S-011", description }))));
    expect(gleichzeitig.map((ergebnis) => ergebnis.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("lässt doppelte Nummern aus der Zeit davor bearbeiten", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('D-1', 'Eins', 'Stk.', 100, 1900)`;
    const [zwei] = await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('D-1', 'Zwei', 'Stk.', 100, 1900) returning id`;
    expect((await stamm.updateArticle(actor, String(zwei!.id), artikel({ number: "D-1", unitPrice: 200 }))).unitPrice).toBe(200);
  });

  it("nimmt Art, GTIN und Einkaufspreis und ergänzt die Art nach der Einheit", async () => {
    const ware = await stamm.createArticle(actor, artikel({ gtin: "4006381333931", purchasePriceExact: 185 }));
    expect(ware).toMatchObject({ kind: "produkt", gtin: "4006381333931", purchasePriceExact: 185 });
    expect((await stamm.createArticle(actor, artikel({ unit: "Std." }))).kind).toBe("dienstleistung");
    expect((await stamm.patchArticle(actor, ware.id, { unitPrice: 300 }))!).toMatchObject({ kind: "produkt", gtin: "4006381333931", purchasePriceExact: 185 });
    await expect(stamm.patchArticle(actor, ware.id, { gtin: "4006381333932" })).rejects.toThrow("Prüfziffer");
  });

  it("hält fest, was 0 % bei einem Artikel heißt, und vergisst es mit einem anderen Steuersatz", async () => {
    const a = await stamm.createArticle(actor, artikel({ taxRate: 0 as const, zeroTax: "steuerfrei" as const }));
    expect(a.zeroTax).toBe("steuerfrei");
    expect((await stamm.patchArticle(actor, a.id, { description: "Briefmarke" }))!.zeroTax).toBe("steuerfrei");
    expect((await stamm.patchArticle(actor, a.id, { taxRate: 1900 }))!.zeroTax).toBeNull();
    expect((await stamm.patchArticle(actor, a.id, { zeroTax: "nullsatz" }))!.zeroTax).toBeNull();
    expect((await stamm.patchArticle(actor, a.id, { taxRate: 0 }))!.zeroTax).toBeNull();
    expect((await stamm.createArticle(actor, artikel({ zeroTax: "nullsatz" as const }))).zeroTax).toBeNull();
  });

  it("schreibt die GTIN des Artikels an die Position; festgeschrieben bleibt sie, wie sie war", async () => {
    const { id: articleId } = await stamm.createArticle(actor, artikel({ gtin: "4006381333931" }));
    const { id } = await entwurf([position({ articleId }), position({ description: "Frei" })]);
    expect((await r.getInvoice(id))!.lines.map((line) => line.gtin)).toEqual(["4006381333931", null]);
    const { OHNE_UMSATZSTAND } = await import("../rechnungen/umsatzgrenze.ts");
    const { xml } = await r.finalizeInvoice(actor, id, OHNE_UMSATZSTAND);
    expect(xml!.match(/<ram:GlobalID schemeID="0160">\d+/g)).toEqual(['<ram:GlobalID schemeID="0160">4006381333931']);
    await stamm.patchArticle(actor, articleId, { gtin: "96385074" });
    expect((await r.getInvoice(id))!.lines[0]!.gtin).toBe("4006381333931");
    await expect(sql`update openbuch_invoice_line_extras set gtin = null`).rejects.toThrow("festgeschrieben");
  });

  it("löscht nur Artikel, die nirgends stehen, samt Kundenrabatt", async () => {
    const [verknuepft, ueberNummer, inVorlage, frei] = await Promise.all(
      ["Verknüpft", "Über Nummer", "In Vorlage", "Frei"].map((description, i) => stamm.createArticle(actor, artikel({ description, number: `L-${i}` }))),
    );
    await entwurf([position({ articleId: verknuepft!.id }), position({ itemNumber: "L-1" })]);
    const [kunde] = await sql`select id from contacts`;
    await r.createRecurring(actor, {
      ...{ name: "Wartung", active: true, contactId: String(kunde!.id), format: "zugferd", paymentTermDays: 14, note: "", taxTreatment: "regulaer" },
      ...{ exemptionReason: "", lines: [position({ itemNumber: "L-2" })], recurrence: "P1M", nextDate: "2099-01-01", endDate: null },
      ...{ servicePeriod: "laufend", mode: "entwurf", sendByMail: false },
    });
    await stamm.updateArticle(actor, frei!.id, artikel({ description: "Frei" }), [{ contactId: String(kunde!.id), discount: { kind: "prozent", value: 500 } }]);
    const ids = [verknuepft, ueberNummer, inVorlage, frei].map((a) => a!.id);
    expect(await stamm.deleteArticles(actor, ids)).toEqual({ geloescht: 1, benutzt: 3 });
    expect((await stamm.listArticles()).map((a) => a.description).sort()).toEqual(["In Vorlage", "Verknüpft", "Über Nummer"]);
    expect(await stamm.deleteArticles(actor, ids)).toEqual({ geloescht: 0, benutzt: 3 });
    expect(await sql`select action from audit_log where table_name = 'articles' and action = 'DELETE' and old_value ->> 'id' = ${frei!.id}`).toHaveLength(1);
  });

  it("archiviert viele und zählt nur die geänderten", async () => {
    const [a, b] = await Promise.all(["A", "B"].map((description) => stamm.createArticle(actor, artikel({ description }))));
    expect(await stamm.setArticlesArchived(actor, [a!.id], true)).toBe(1);
    expect(await stamm.setArticlesArchived(actor, [a!.id, b!.id], true)).toBe(1);
    expect(await stamm.listArticles()).toEqual([]);
  });

  it("liest die eigene CSV-Datei unverändert wieder ein und übernimmt geänderte Preise", async () => {
    await stamm.createArticle(
      actor,
      artikel({ number: "C-1", gtin: "4006381333931", unitPrice: 2, unitPriceExact: 185, purchasePriceExact: 111, note: "=Summe; „A“" }),
    );
    await stamm.createArticle(
      actor,
      artikel({ number: "C-2", description: "-Abzug", detail: "Zeile 1\nZeile 2", unit: "Std.", unitPrice: -123_456, priceIncludesTax: true }),
    );
    await stamm.createArticle(actor, artikel({ number: "C-3", description: "Fein", kind: "dienstleistung", unitPrice: -12_346, unitPriceExact: -1_234_567 }));
    const { csv, filename } = await stamm.artikelDatei({}, "2026-10-01");
    expect(filename).toBe("Artikel-2026-10-01-Testfirma.csv");
    const plan = async (text: string) => {
      const read = readCsvTable(new TextEncoder().encode(text), { encoding: "auto", delimiter: "auto" });
      if (!read.ok) throw new Error(read.error);
      const mapping = suggestMapping(read.table.header, ARTICLE_FIELDS);
      expect(Object.values(mapping).every((index) => index !== null)).toBe(true);
      return stamm.planArticleUpdateImport(db, read.table, mapping);
    };
    expect(await plan(csv)).toMatchObject([1, 2, 3].map(() => ({ status: "unveraendert" })));
    expect(csv).toContain("0,0185");
    const geaendert = await plan(csv.replace("0,0185", "0,0199").replace("0,0111", "0,012"));
    expect(geaendert.map((row) => row.message)).toEqual(["Ändert: Preis, Einkaufspreis", null, null]);
    expect((await stamm.artikelDatei({ art: "produkt" }, "2026-10-01")).csv.trim().split("\r\n")).toHaveLength(2);
  });
});
