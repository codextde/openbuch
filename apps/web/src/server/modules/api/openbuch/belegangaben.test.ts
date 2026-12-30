import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/* Angaben aus dem Rechnungseditor über die REST-API: Zahlungsbedingung, Titel, Datum, QR-Codes, Preisart und Artikel */
describe.skipIf(!testDatabaseUrl)("REST-API: Zahlungsbedingung, Titel und Artikel (Postgres)", () => {
  let t: TestApi;
  let kunde: string;
  let bedingung: string;
  const zeile = { description: "Keramikbecher", quantity: 2000, unit: "Stk.", unitPrice: 2_400, taxRate: 1900 };
  const RECHTE = ["rechnungen:entwuerfe", "angebote:entwuerfe", "kontakte:schreiben", "artikel:schreiben", "stammdaten:lesen"] as const;

  beforeAll(async () => {
    t = await testApi();
  }, 120_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await t.sql`delete from openbuch_payment_terms`;
    await testFirma(t.sql);
    kunde = (await t.sql`insert into contacts (name, strasse, plz, ort) values ('Lena Muster', 'Weg 1', '10115', 'Berlin') returning id`)[0]!.id;
    const stammdaten = await import("../../stammdaten/index.ts");
    bedingung = (
      await stammdaten.speichereZahlungsbedingung(AKTEUR, null, {
        name: "30 Tage, 8 Tage 2 %",
        paymentTermDays: 30,
        skonto: [{ days: 8, percent: 200 }],
        textDe: "",
        textEn: "",
      })
    ).id;
  }, 120_000);

  it("nennt die Zahlungsbedingungen und übernimmt eine mit Zahlungsziel und Skonto", async () => {
    const token = await t.token([...RECHTE]);
    const liste = (await t.call(token, "GET", "/zahlungsbedingungen")).json.data;
    expect(liste).toMatchObject([
      { id: null, default: true },
      { id: bedingung, name: "30 Tage, 8 Tage 2 %", paymentTermDays: 30, skonto: [{ days: 8, percent: 200 }], default: false },
    ]);
    const { status, json } = await t.call(token, "POST", "/rechnungen", {
      contactId: kunde,
      paymentTermId: bedingung,
      title: "Honorarrechnung",
      dateKind: "lieferung",
      giroCode: false,
      lines: [zeile],
    });
    expect(status, JSON.stringify(json)).toBe(201);
    expect(json).toMatchObject({
      paymentTerm: { id: bedingung, name: "30 Tage, 8 Tage 2 %" },
      paymentTermDays: 30,
      skonto: [{ days: 8, percent: 200 }],
      title: "Honorarrechnung",
      dateKind: "lieferung",
      giroCode: false,
      paymentLink: true,
    });
    // Nur Genanntes ändert sich; ein eigenes Zahlungsziel löst die Bedingung
    const notiz = await t.call(token, "PATCH", `/rechnungen/${json.id}`, { note: "Danke" });
    expect(notiz.json).toMatchObject({ paymentTerm: { id: bedingung }, title: "Honorarrechnung", giroCode: false });
    const eigenes = await t.call(token, "PATCH", `/rechnungen/${json.id}`, { paymentTermDays: 14, title: null, giroCode: true });
    expect(eigenes.json).toMatchObject({ paymentTerm: null, paymentTermDays: 14, title: null, giroCode: true, dateKind: "lieferung" });
  }, 60_000);

  it("lässt den Sicherheitseinbehalt aus dem Editor stehen, wenn ein Aufruf etwas anderes ändert", async () => {
    const token = await t.token([...RECHTE]);
    const { id } = (await t.call(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile] })).json;
    await t.sql`insert into openbuch_invoice_extras (id, retention_percent, retention_amount, retention_due) values (${id}, 500, 0, '2031-06-30')`;
    const geaendert = await t.call(token, "PATCH", `/rechnungen/${id}`, { note: "Danke", lines: [{ ...zeile, quantity: 4000 }] });
    expect(geaendert.status, JSON.stringify(geaendert.json)).toBe(200);
    // 5 % von 114,24 € brutto
    const [angaben] = await t.sql`select retention_percent, retention_amount, retention_due::text from openbuch_invoice_extras where id = ${id}`;
    expect(angaben).toMatchObject({ retention_percent: 500, retention_amount: 571, retention_due: "2031-06-30" });
  }, 60_000);

  it("setzt und liest Sicherheitseinbehalt und Freistellungsbescheinigung, PATCH lässt beides stehen und nimmt es mit null weg", async () => {
    const token = await t.token([...RECHTE]);
    const senden = (retention: unknown) => t.call(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile], retention, exemptionCertificate: true });
    const { status, json } = await senden({ percent: 500, dueDate: "2031-06-30" });
    expect(status, JSON.stringify(json)).toBe(201);
    // 5 % von 57,12 € brutto
    const einbehalt = { percent: 500, amount: 286, dueDate: "2031-06-30" };
    expect(json).toMatchObject({ retention: einbehalt, exemptionCertificate: true, reason: null, reasonPrinted: false, concerns: [] });
    const pfad = `/rechnungen/${json.id}`;
    await t.call(token, "PATCH", pfad, { note: "Danke" });
    expect((await t.call(token, "GET", pfad)).json).toMatchObject({ retention: einbehalt, exemptionCertificate: true });
    const fest = await t.call(token, "PATCH", pfad, { retention: { amount: 1_000, dueDate: "2030-12-31" } });
    expect(fest.json).toMatchObject({ retention: { percent: null, amount: 1_000, dueDate: "2030-12-31" } });
    const ohne = await t.call(token, "PATCH", pfad, { retention: null, exemptionCertificate: false });
    expect(ohne.json).toMatchObject({ retention: null, exemptionCertificate: false });

    for (const falsch of [{ dueDate: "2031-06-30" }, { percent: 500, amount: 100, dueDate: "2031-06-30" }, { percent: 500 }])
      expect((await senden(falsch)).status, JSON.stringify(falsch)).toBe(400);
  }, 60_000);

  it("nennt Grund und betroffene Rechnungen einer freien Korrektur", async () => {
    const token = await t.token([...RECHTE]);
    const { freieKorrekturAnlegen } = await import("../../rechnungen/index.ts");
    const concerns = [{ number: "ALT-7", issueDate: "2026-03-02" }];
    const { id } = await freieKorrekturAnlegen(AKTEUR, {
      contactId: kunde,
      issueDate: "2026-10-05",
      serviceFrom: "2026-01-01",
      serviceTo: "2026-09-30",
      taxTreatment: "regulaer",
      priceMode: "netto",
      lines: [{ description: "Jahresbonus", amount: 100_00, taxRate: 1900 }],
      concerns,
      reason: "Jahresbonus",
      reasonPrinted: true,
    });
    expect((await t.call(token, "GET", `/rechnungen/${id}`)).json).toMatchObject({ correctsId: null, concerns, reason: "Jahresbonus", reasonPrinted: true });
  }, 60_000);

  it("lehnt Zahlungsbedingung samt Zahlungsziel, unbekannte und einen falschen Titel ab", async () => {
    const token = await t.token([...RECHTE]);
    const senden = async (felder: object) => (await t.call(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile], ...felder })).json.error;
    expect(await senden({ paymentTermId: bedingung, paymentTermDays: 14 })).toMatchObject({ code: "unprocessable", issues: [{ path: "paymentTermId" }] });
    expect(await senden({ paymentTermId: kunde })).toMatchObject({ code: "unprocessable", issues: [{ path: "paymentTermId" }] });
    expect(await senden({ title: "Gutschrift" })).toMatchObject({ issues: [{ path: "title" }] });
    expect(await senden({ extras: { title: "x" } })).toMatchObject({ code: "validation_failed" });
    expect(await senden({ lines: [{ ...zeile, articleId: kunde }] })).toMatchObject({ code: "unprocessable", issues: [{ path: "lines.0.articleId" }] });
    expect((await t.sql`select count(*)::int as n from invoices`)[0]!.n).toBe(0);
  }, 60_000);

  it("setzt Vorgaben am Kontakt, die neue Rechnungen und Vorlagen übernehmen", async () => {
    const token = await t.token([...RECHTE, "rechnungen:vorlagen-anlegen", "rechnungen:vorlagen-bearbeiten"]);
    const kontakt = await t.call(token, "PATCH", `/kontakte/${kunde}`, { paymentTermId: bedingung, priceMode: "brutto", paymentLink: false });
    expect(kontakt.json, JSON.stringify(kontakt.json)).toMatchObject({
      paymentTermId: bedingung,
      paymentTermDays: 30,
      priceMode: "brutto",
      paymentLink: false,
    });
    expect((await t.call(token, "GET", "/kontakte")).json.data[0]).toMatchObject({ paymentTermId: bedingung, giroCode: true, paymentLink: false });
    const neu = await t.call(token, "POST", "/kontakte", { name: "Nordwerk GmbH", paymentTermId: bedingung });
    expect(neu.json).toMatchObject({ paymentTermId: bedingung, paymentTermDays: 30 });
    // Der Preis bleibt netto, solange der Aufruf nichts anderes sagt: sonst änderte eine Einstellung im Editor fremde Beträge
    const rechnung = await t.call(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile] });
    expect(rechnung.json).toMatchObject({ paymentTerm: { id: bedingung }, paymentTermDays: 30, paymentLink: false, priceMode: "netto", net: 4_800 });
    expect((await t.call(token, "PATCH", `/kontakte/${kunde}`, { paymentTermDays: 10 })).json).toMatchObject({ paymentTermId: null, paymentTermDays: 10 });

    const vorlage = { name: "Wartung", contactId: kunde, recurrence: "P1M", nextDate: "2027-02-01", lines: [zeile] };
    const angelegt = await t.call(token, "POST", "/rechnungen/wiederkehrend", { ...vorlage, paymentTermId: bedingung, title: "Wartungsrechnung" });
    expect(angelegt.status, JSON.stringify(angelegt.json)).toBe(201);
    const pfad = `/rechnungen/wiederkehrend/${angelegt.json.id}`;
    expect((await t.call(token, "GET", pfad)).json).toMatchObject({ paymentTerm: { id: bedingung }, paymentTermDays: 30, title: "Wartungsrechnung" });
    expect((await t.call(token, "PATCH", pfad, { giroCode: false, paymentTermDays: 7 })).status).toBe(200);
    expect((await t.call(token, "GET", pfad)).json).toMatchObject({ paymentTerm: null, paymentTermDays: 7, giroCode: false, title: "Wartungsrechnung" });
    expect((await t.call(token, "POST", "/rechnungen/wiederkehrend", { ...vorlage, extras: { title: "x" } })).status).toBe(400);
  }, 60_000);

  it("verknüpft Positionen mit dem Artikel, rechnet genaue Preise und löscht nur unbenutzte Artikel", async () => {
    const token = await t.token([...RECHTE]);
    const artikel = {
      number: "K-1",
      description: "Becher",
      unit: "Stk.",
      unitPrice: 2,
      unitPriceExact: 185,
      taxRate: 1900,
      gtin: "4006381333931",
      kind: "produkt",
    };
    const { id } = (await t.call(token, "POST", "/artikel", artikel)).json;
    const doppelt = await t.call(token, "POST", "/artikel", { ...artikel, description: "Noch einer" });
    expect(doppelt.status).toBe(422);
    const frei = (await t.call(token, "POST", "/artikel", { ...artikel, number: "K-2", gtin: "", kind: "dienstleistung" })).json.id;
    expect((await t.call(token, "GET", "/artikel?gtin=4006381333931")).json.data).toMatchObject([{ id }]);
    expect((await t.call(token, "GET", "/artikel?kind=dienstleistung")).json.data).toMatchObject([{ id: frei }]);

    const lines = [{ ...zeile, articleId: id, unitPrice: 2, unitPriceExact: 185, quantity: 1_000_000 }];
    const rechnung = await t.call(token, "POST", "/rechnungen", { contactId: kunde, lines });
    expect(rechnung.json, JSON.stringify(rechnung.json)).toMatchObject({ net: 1_850, lines: [{ articleId: id, unitPriceExact: 185 }] });
    const angebot = await t.call(token, "POST", "/angebote", { contactId: kunde, lines, title: "Kostenvoranschlag", paymentTermId: bedingung });
    expect(angebot.json, JSON.stringify(angebot.json)).toMatchObject({
      title: "Kostenvoranschlag",
      paymentTerm: { id: bedingung },
      lines: [{ articleId: id }],
    });

    expect((await t.call(token, "DELETE", `/artikel/${id}`)).status).toBe(409);
    expect((await t.call(token, "DELETE", `/artikel/${frei}`)).status).toBe(204);
    expect((await t.call(token, "GET", `/artikel/${frei}`)).status).toBe(404);
  }, 60_000);
});
