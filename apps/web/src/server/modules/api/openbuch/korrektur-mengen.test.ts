import { pruefeAmtlich } from "@haben/dokumente/amtliche-regeln";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/**
 * Teile der Menge über mehrere Korrekturen: nie mehr als berechnet (§ 17 Abs. 1 UStG), und die letzte nimmt auf den Cent, was übrig ist.
 */
describe.skipIf(!testDatabaseUrl)("REST-API: Korrekturen über Teile der Menge (Postgres)", () => {
  let t: TestApi;
  let kunde: string;
  let token: string;

  beforeAll(async () => {
    t = await testApi();
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
    token = await t.token(["kontakte:schreiben", "rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", { finalizeUnpaid: true });
    kunde = (
      await t.call(token, "POST", "/kontakte", { name: "Kundin Alpha", strasse: "Lindenweg 3", plz: "10115", ort: "Berlin", email: "alpha@example.test" })
    ).json.id;
  }, 120_000);

  const zeile = (description: string, stueck: number, unitPrice: number, extra: Record<string, unknown> = {}) => ({
    ...{ description, quantity: stueck * 1000, unit: "Stk.", unitPrice, taxRate: 1900 },
    ...extra,
  });
  const BEZAHLT = { paymentMethod: "bereits_bezahlt", paidVia: "eBay", paidOn: "2026-11-02" };
  const rechnung = async (lines: unknown[], extra: Record<string, unknown> = {}): Promise<string> => {
    const kopf = { contactId: kunde, issueDate: "2026-11-02", serviceFrom: "2026-11-02" };
    const entwurf = await t.call(token, "POST", "/rechnungen", { ...kopf, lines, ...extra });
    expect(entwurf.status, JSON.stringify(entwurf.json)).toBe(201);
    const fest = await t.call(token, "POST", `/rechnungen/${entwurf.json.id}/festschreiben`, {});
    expect(fest.status, JSON.stringify(fest.json)).toBe(200);
    return entwurf.json.id;
  };
  const zurueck = async (id: string, stueck: number, position = 1) => {
    const { status, json } = await t.call(token, "POST", `/rechnungen/${id}/korrektur`, {
      ...{ quantities: [{ position, quantity: stueck * 1000 }], festschreiben: true },
    });
    return status === 201 ? { net: json.net as number, tax: json.tax as number } : { status, fehler: json.error.message as string };
  };
  const abgelehnt = (text: RegExp) => ({ status: 422, fehler: expect.stringMatching(text) });
  const becher = (rabatt: number) => rechnung([zeile("Becher", 5, 100_00), zeile("Maschine", 1, 1000_00)], { discount: { kind: "betrag", value: rabatt } });
  /** Netto und Steuer von Rechnung und Korrekturen zusammen; die Bücher sind dabei ohne Befund */
  const stand = async () => {
    // Nur die Zeilen dieses Falls: Das Räumen dazwischen lässt alte Siegel stehen
    const zeilen = t.sql`select id::text from invoices union all select id::text from journal_entries`;
    expect(await t.sql`select * from haben_integrity_problems(1000) where zeile is null or zeile in (${zeilen})`).toEqual([]);
    const [summe] =
      await t.sql`select sum(net)::int as net, sum(tax)::int as tax, count(*) filter (where kind = 'korrektur')::int as korrekturen from invoices`;
    return summe;
  };

  it("nimmt fünf Becher mit Anteil am Gesamtrabatt nur einmal zurück, auch bei demselben Aufruf zweimal", async () => {
    const id = await becher(900_00);
    expect(await zurueck(id, 5)).toEqual({ net: -200_00, tax: -38_00 });
    expect(await zurueck(id, 5)).toEqual(abgelehnt(/„Becher“ ist schon ganz zurückgenommen/));
    expect(await stand()).toEqual({ net: 400_00, tax: 76_00, korrekturen: 1 });
  }, 60_000);

  it("nimmt nach fünf Bechern keinen sechsten zurück und nennt vorher, wie viele noch gehen", async () => {
    const id = await becher(300_00);
    expect(await zurueck(id, 2)).toMatchObject({ net: -160_00 });
    expect(await zurueck(id, 4)).toEqual(abgelehnt(/„Becher“ lassen sich nur noch 3\sStk\. zurücknehmen/));
    expect(await zurueck(id, 3)).toMatchObject({ net: -240_00 });
    expect(await zurueck(id, 1)).toEqual(abgelehnt(/schon ganz zurückgenommen/));
    expect(await stand()).toMatchObject({ net: 800_00, korrekturen: 2 });
  }, 60_000);

  it("von zwei gleichzeitigen Aufrufen bucht nur einer", async () => {
    const id = await becher(900_00);
    const beide = await Promise.all([zurueck(id, 5), zurueck(id, 5)]);
    expect(beide.filter((antwort) => "net" in antwort)).toEqual([{ net: -200_00, tax: -38_00 }]);
    expect(await stand()).toEqual({ net: 400_00, tax: 76_00, korrekturen: 1 });
  }, 60_000);

  it("zählt Korrekturen aus der App mit und begrenzt auch sie; nach einem Nachlass verweist sie dorthin", async () => {
    const rechnungen = await import("../../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../../auswertungen/index.ts");
    const position = async (id: string) => (await t.sql`select id from invoice_lines where invoice_id = ${id} and position = 1`)[0]!.id as string;
    const inDerApp = async (id: string, aendern: Record<string, unknown> = {}) => {
      const entwurf = await rechnungen.createCorrection(AKTEUR, id, "2026-11-20", { kind: "positionen", lineIds: [await position(id)] });
      const { invoice, lines } = (await rechnungen.getInvoice(entwurf.id))!;
      const [line] = lines;
      const eingabe = { ...invoice, skonto: [], discount: null, lines: [{ ...line!, taxRate: 1900 as const, discount: null, ...aendern }] };
      await rechnungen.updateDraft(AKTEUR, entwurf.id, eingabe as unknown as Parameters<typeof rechnungen.updateDraft>[2]);
      return rechnungen.finalizeInvoice(AKTEUR, entwurf.id, kleinunternehmerStand);
    };
    // Drei von fünf Bechern in der App, mit ihrem Anteil am Gesamtrabatt von 120,00 €
    const id = await becher(600_00);
    expect(await inDerApp(id, { quantity: 3000, discount: { kind: "betrag", value: -120_00 } })).toMatchObject({ net: -180_00 });
    expect(await zurueck(id, 3)).toEqual(abgelehnt(/nur noch 2\sStk\./));
    expect(await zurueck(id, 2)).toMatchObject({ net: -120_00 });
    await expect(inDerApp(id, { quantity: 1000, discount: { kind: "betrag", value: -40_00 } })).rejects.toThrow(/schon ganz zurückgenommen/);

    // Ohne den Anteil am Rabatt nähme die App 500,00 € für Becher zurück, die 300,00 € gekostet haben
    const ohneRabatt = await becher(600_00);
    await expect(inDerApp(ohneRabatt)).rejects.toThrow(/„Becher“ sind nach Rabatt nur noch 300,00\s€ netto übrig/);

    const nachlass = await becher(600_00);
    await inDerApp(nachlass, { unitPrice: -10_00 });
    expect(await zurueck(nachlass, 2)).toEqual(abgelehnt(/schon mit einem anderen Preis korrigiert/));
  }, 120_000);

  it.each([
    ["10 % auf alles", [zeile("Dose", 3, 3_33)], { discount: { kind: "prozent", value: 1000 } }, [-3_00, -3_00, -2_99]],
    ["10 % auf die Position", [zeile("Dose", 3, 3_33, { discount: { kind: "prozent", value: 1000 } })], {}, [-3_00, -3_00, -2_99]],
    ["1,00 € auf alles", [zeile("Dose", 3, 10_00)], { discount: { kind: "betrag", value: 1_00 } }, [-9_67, -9_67, -9_66]],
    ["Einzelpreis mit vier Nachkommastellen", [zeile("Schraube", 3, 33, { unitPriceExact: 33_33 })], {}, [-33, -33, -34]],
  ])(
    "das letzte Stück nimmt genau den Rest: %s",
    async (_name, lines, extra, betraege) => {
      const id = await rechnung(lines, { ...extra, ...BEZAHLT });
      for (const net of betraege) expect(await zurueck(id, 1)).toMatchObject({ net });
      expect(await stand()).toEqual({ net: 0, tax: 0, korrekturen: 3 });
      const [letzte] = await t.sql`select xml from invoices where kind = 'korrektur' order by number desc limit 1`;
      expect((await pruefeAmtlich(letzte!.xml))?.filter((befund) => befund.stufe === "fehler")).toEqual([]);
    },
    60_000,
  );

  it("mit Bruttopreisen stimmen am Ende Brutto, Netto und Steuer", async () => {
    const id = await rechnung([zeile("Dose", 3, 3_33)], { priceMode: "brutto", discount: { kind: "prozent", value: 1000 }, ...BEZAHLT });
    for (const _ of [1, 2, 3]) expect(await zurueck(id, 1)).toHaveProperty("net");
    expect(await stand()).toEqual({ net: 0, tax: 0, korrekturen: 3 });
  }, 60_000);

  it("neben einer anderen Position zum selben Satz bleibt genau deren Betrag", async () => {
    const id = await rechnung([zeile("Dose", 3, 3_33, { discount: { kind: "prozent", value: 1000 } }), zeile("Regal", 1, 50_00)]);
    for (const net of [-3_00, -3_00, -2_99]) expect(await zurueck(id, 1)).toMatchObject({ net });
    expect(await stand()).toMatchObject({ net: 50_00, tax: 9_50 });
  }, 60_000);

  it("hebt die letzte Korrektur eine unbezahlte Rechnung ganz auf, nennt sie den Storno statt einer Rundung", async () => {
    const id = await rechnung([zeile("Dose", 3, 3_33)], { discount: { kind: "prozent", value: 1000 } });
    expect(await zurueck(id, 2)).toMatchObject({ net: -5_99 });
    expect(await zurueck(id, 1)).toEqual(abgelehnt(/hebt die ganze Rechnung auf. Das ist ein Storno/));
  }, 60_000);
});
