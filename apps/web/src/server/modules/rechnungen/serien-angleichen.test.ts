import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

// Vorlagen, deren Artikel sich geändert haben, und Kundendaten, die sich seit dem Speichern eines Belegs geändert haben
describe.skipIf(!testDatabaseUrl)("Geänderte Artikel und Kunden (Postgres)", () => {
  let recurring: typeof import("./recurring.ts");
  let angleichen: typeof import("./serien-angleichen.ts");
  let articles: typeof import("../stammdaten/articles.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let kontakt: typeof import("../stammdaten/kontakt-aenderungen.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";
  const kunde = {
    kundennummer: "10001",
    name: "Hausverwaltung Beispiel",
    strasse: "Hafenstraße 5",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "a@example.com",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    recurring = await import("./recurring.ts");
    angleichen = await import("./serien-angleichen.ts");
    articles = await import("../stammdaten/articles.ts");
    contacts = await import("../stammdaten/contacts.ts");
    kontakt = await import("../stammdaten/kontakt-aenderungen.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate recurring_invoices, articles, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    contactId = (await contacts.createContact(actor, kunde)).id;
  });

  const wartung = { number: "W-1", description: "Wartung", detail: "monatlich", unit: "Stk.", unitPrice: 5000, taxRate: 1900 as const };
  async function vorlage(name: string, articleId: string, line: object = {}) {
    const position = { description: "Wartung", detail: "monatlich", itemNumber: "W-1", quantity: 1000, unit: "Stk.", unitPrice: 5000, taxRate: 1900 as const };
    const articleState = { price: 500_000, priceIncludesTax: false, description: "Wartung", detail: "monatlich" };
    return recurring.createRecurring(actor, {
      name,
      active: true,
      contactId,
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      lines: [
        { ...position, articleId, articleState, ...line },
        { ...position, description: "Frei", itemNumber: "" },
      ],
      recurrence: "P1M",
      nextDate: "2029-01-31",
      endDate: null,
      servicePeriod: "laufend",
      mode: "entwurf",
    });
  }
  const lines = async (id: string) => (await recurring.getRecurring(id))!.recurring.lines;

  it("findet geänderte Vorlagen und gleicht mehrere auf einmal an, von Hand geänderte Positionen nicht", async () => {
    const article = await articles.createArticle(actor, wartung);
    const [a, b, c] = [await vorlage("A", article.id), await vorlage("B", article.id), await vorlage("C", article.id, { unitPrice: 4500 })];
    expect(await angleichen.geaenderteVorlagen()).toEqual([]);

    await articles.patchArticle(actor, article.id, { unitPrice: 5500, detail: "monatlich, mit Anfahrt" });
    const offen = await angleichen.geaenderteVorlagen();
    expect(
      offen.map(({ name, positionen }) => [name, positionen.map((p) => [p.position, p.vonHand, p.preis?.alt.unitPrice, p.preis?.neu.unitPrice])]).sort(),
    ).toEqual([
      ["A", [[1, false, 5000, 5500]]],
      ["B", [[1, false, 5000, 5500]]],
      ["C", [[1, true, 4500, 5500]]],
    ]);

    expect(await angleichen.vorlagenAngleichen(actor, [a.id, b.id, c.id])).toBe(2);
    expect((await lines(a.id))[0]).toMatchObject({ unitPrice: 5500, detail: "monatlich, mit Anfahrt", articleState: { price: 550_000 } });
    expect((await lines(a.id))[1]).toMatchObject({ description: "Frei", unitPrice: 5000 });
    expect((await lines(c.id))[0]).toMatchObject({ unitPrice: 4500, detail: "monatlich" });
    expect((await angleichen.geaenderteVorlagen()).map(({ name }) => name)).toEqual(["C"]);
    // Ein zweiter Aufruf hat nichts mehr zu tun
    expect(await angleichen.vorlagenAngleichen(actor, [a.id, b.id])).toBe(0);
  });

  it("lässt eine Vorlage stehen, wenn ihr fester Arbeitsanteil den neuen Preis überstiege", async () => {
    const article = await articles.createArticle(actor, wartung);
    const { id } = await vorlage("A", article.id, { arbeitskosten: true, arbeitsanteil: { kind: "betrag", value: 4000 } });
    await articles.patchArticle(actor, article.id, { unitPrice: 3000 });
    await expect(angleichen.vorlagenAngleichen(actor, [id])).rejects.toThrow(/A, Position 1/);
    expect((await lines(id))[0]).toMatchObject({ unitPrice: 5000 });
  });

  it("nennt, was sich am Kunden seit einem Zeitpunkt geändert hat, nicht was wieder wie vorher ist", async () => {
    const vorher = new Date(Date.now() + 1);
    await new Promise((fertig) => setTimeout(fertig, 5));
    expect(await kontakt.kontaktaenderungen(contactId, vorher)).toEqual([]);
    await contacts.updateContact(actor, contactId, { ...kunde, strasse: "Neuer Wall 1", ort: "Berlin" });
    await contacts.updateContact(actor, contactId, { ...kunde, strasse: "Neuer Wall 1", paymentTermDays: 30 });
    expect(await kontakt.kontaktaenderungen(contactId, vorher)).toEqual([
      { feld: "strasse", name: "Straße", alt: "Hafenstraße 5", neu: "Neuer Wall 1" },
      { feld: "payment_term_days", name: "Zahlungsziel in Tagen", alt: "", neu: "30" },
    ]);
    expect(await kontakt.kontaktaenderungen(contactId, new Date(Date.now() + 60_000))).toEqual([]);
  });
});
