import { addDays } from "@haben/core";
import { type Testamazon, type Testeinkauf, testeinkauf, testPdf, TESTZUGANG } from "@haben/import/testeinkauf";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";

const ACTOR = "inhaber";
const vorTagen = (tage: number): string => addDays(today(), -tage);
const AB = vorTagen(20);
const vor = (tage: number) => `${vorTagen(tage)}T12:00:00Z`;
const einkauf = (nr: number, angaben: Partial<Testeinkauf> = {}): Testeinkauf => ({
  ...{ bestellung: `302-${nr}`, sendung: `S${nr}`, am: vor(5), posten: [1999, 501], nummer: `DE-${nr}` },
  ...angaben,
});

/* Vom Umsatz bei Amazon bis zum Beleg unter „Zu prüfen“; den Client selbst prüft packages/import/src/amazon-business */
describe.skipIf(!testDatabaseUrl)("Amazon Business (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("./index.ts");
  const amazon: Testamazon = { einkaeufe: [] };

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await import("./index.ts");
    m.setAmazonEinkaufAbruf(testeinkauf(amazon) as Parameters<typeof m.setAmazonEinkaufAbruf>[0]);
  }, 120_000);
  afterAll(async () => {
    m?.setAmazonEinkaufAbruf(null);
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_amazon_einkaeufe, openbuch_amazon_einkauf, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort) values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg')`;
    Object.assign(amazon, { einkaeufe: [], gesperrt: false, anfragen: [] });
  });

  const verbinden = (contactId: string | null = null) => m.einkaufszugangSpeichern(ACTOR, { ...TESTZUGANG, ab: AB, contactId });
  /** Ein Takt des Zeitplans; `morgen` macht Wartendes fällig */
  const takt = async (morgen = false) => {
    if (morgen) {
      await sql`update openbuch_amazon_einkaeufe set naechster_versuch = now()`;
      await sql`update openbuch_amazon_einkauf set letzter_abruf = now() - interval '25 hours'`;
    }
    return m.runDueAmazonEinkaeufe();
  };
  const einkaeufe = () => sql`select bestellung, art, status, rechnungsnummer from openbuch_amazon_einkaeufe order by bestellung, art desc`;
  const belege = () =>
    sql`select d.filename, d.note, d.invoice_number, d.supplier_name, d.status, c.name as kontakt from documents d left join contacts c on c.id = d.supplier_contact_id order by d.filename`;

  it("holt je Lieferung die Rechnung und die Gutschrift, mit Bestellnummer, Verkäufer und Rechnungsnummer", async () => {
    amazon.einkaeufe = [
      einkauf(1),
      einkauf(1, { gutschrift: true, posten: [501], nummer: "DE-1-G" }),
      einkauf(2, { verkaeufer: "Büro Nord GmbH" }),
      einkauf(9, { am: vor(30) }),
    ];
    await verbinden();
    expect(await takt()).toEqual({ neu: 0, fehler: [] });
    expect(await takt()).toEqual({ neu: 3, fehler: [] });
    expect((await einkaeufe()).map((e) => [e.bestellung, e.art, e.status])).toEqual([
      ["302-1", "rechnung", "uebernommen"],
      ["302-1", "gutschrift", "uebernommen"],
      ["302-2", "rechnung", "uebernommen"],
    ]);
    const [gutschrift, erste, zweite] = await belege();
    expect(gutschrift).toMatchObject({ filename: "Amazon-Gutschrift-DE-1-G.pdf", invoice_number: "DE-1-G" });
    expect(erste).toMatchObject({ filename: "Amazon-Rechnung-DE-1.pdf", invoice_number: "DE-1", status: "neu", kontakt: null });
    expect(zweite).toMatchObject({ note: "Amazon-Bestellung 302-2, verkauft von Büro Nord GmbH", supplier_name: "Büro Nord GmbH" });
  });

  it("legt bei jedem weiteren Lauf nichts doppelt an", async () => {
    amazon.einkaeufe = [einkauf(1)];
    await verbinden();
    for (const morgen of [false, false, true, true]) await takt(morgen);
    await m.einkaufszugangTrennen(ACTOR);
    expect(await takt(true)).toEqual({ neu: 0, fehler: [] });
    await verbinden();
    await takt();
    await takt();
    expect(await belege()).toHaveLength(1);
    expect(await einkaeufe()).toHaveLength(1);
  });

  it("überspringt das PDF, wenn die Rechnung mit derselben Nummer schon da ist", async () => {
    await sql`insert into documents (filename, mime_type, size, sha256, note, invoice_number) values ('E-Rechnung.xml', 'application/xml', 10, ${"a".repeat(64)}, '', 'de- 1')`;
    amazon.einkaeufe = [einkauf(1), einkauf(2, { nummerAmUmsatz: "DE-2" })];
    await verbinden();
    await takt();
    await takt();
    expect((await einkaeufe()).map((e) => [e.rechnungsnummer, e.status])).toEqual([
      ["DE-1", "vorhanden"],
      ["DE-2", "uebernommen"],
    ]);
    expect((await belege()).map((b) => b.filename)).toEqual(["Amazon-Rechnung-DE-2.pdf", "E-Rechnung.xml"]);
    expect(amazon.anfragen!.filter((a) => a === "POST /reports/2021-09-30/reports")).toHaveLength(1);
  });

  it("holt auch die zweite Gutschrift derselben Lieferung, wenn später noch etwas zurückgeht", async () => {
    const gutschrift = (umsatz: string, am: string) => einkauf(1, { gutschrift: true, umsatz, am, posten: [501], nummer: `DE-1-${umsatz}` });
    amazon.einkaeufe = [einkauf(1), gutschrift("G1", vor(4))];
    await verbinden();
    await takt();
    expect(await takt()).toEqual({ neu: 2, fehler: [] });
    amazon.einkaeufe.push(gutschrift("G2", vor(2)));
    await takt(true);
    expect(await takt()).toEqual({ neu: 1, fehler: [] });
    await takt(true);
    // Der Report nennt beide Gutschriften; die zweite Datei darin ist die neue
    expect((await belege()).map((b) => [b.filename, b.invoice_number])).toEqual([
      ["Amazon-Gutschrift-DE-1-G1.pdf", "DE-1-G1"],
      ["Amazon-Gutschrift-DE-1-G2-2.pdf", "DE-1-G2"],
      ["Amazon-Rechnung-DE-1.pdf", "DE-1"],
    ]);
    const jeBeleg = await sql`select count(distinct document_id)::int as belege from openbuch_amazon_einkaeufe where status = 'uebernommen'`;
    expect(jeBeleg).toEqual([{ belege: 3 }]);
  });

  it("holt die Rechnung auch, wenn ein anderer Lieferant dieselbe Nummer vergeben hat", async () => {
    const beleg = (name: string, nummer: string, sha: string) =>
      sql`insert into documents (filename, mime_type, size, sha256, note, invoice_number, supplier_name) values (${name}, 'application/xml', 10, ${sha.repeat(64)}, '', ${nummer}, ${name})`;
    await beleg("Stadtwerke Musterstadt", "2026-17", "a");
    await beleg("Amazon EU S.a.r.l.", "DE-2", "b");
    await beleg("Büro Nord", "DE-3", "c");
    amazon.einkaeufe = [einkauf(1, { nummer: "2026-17" }), einkauf(2), einkauf(3, { verkaeufer: "Büro Nord GmbH" })];
    await verbinden();
    await takt();
    await takt();
    expect((await einkaeufe()).map((e) => [e.rechnungsnummer, e.status])).toEqual([
      ["2026-17", "uebernommen"],
      ["DE-2", "vorhanden"],
      ["DE-3", "vorhanden"],
    ]);
  });

  it("wartet auf Amazon, fragt eine Woche lang nach und sagt dann, dass die Rechnung fehlt", async () => {
    amazon.einkaeufe = [einkauf(1, { dauert: 1 }), einkauf(2, { pdfs: [] })];
    await verbinden();
    await takt();
    expect(await takt()).toEqual({ neu: 0, fehler: [] });
    await sql`update openbuch_amazon_einkaeufe set naechster_versuch = now() where bestellung = '302-1'`;
    expect(await takt()).toEqual({ neu: 1, fehler: [] });
    for (let tag = 0; tag < 14; tag++) await takt(true);
    const [, ohne] = await sql`select status, grund, versuche from openbuch_amazon_einkaeufe order by bestellung`;
    expect(ohne).toMatchObject({ status: "fehlt", versuche: 7 });
    expect(ohne!.grund).toContain("Händler auf dem Marktplatz");
    const { fehlend } = await m.einkaufsuebersicht();
    amazon.einkaeufe[1]!.pdfs = [testPdf("nachgereicht")];
    await m.einkaufNochmal(ACTOR, fehlend[0]!.id);
    await takt();
    expect(await takt()).toEqual({ neu: 1, fehler: [] });
  });

  it("nimmt den festen Lieferanten und mehrere PDFs einer Lieferung ohne geratene Nummer", async () => {
    const [kontakt] = await sql`insert into contacts (name, is_supplier) values ('Amazon', true) returning id`;
    const [kunde] = await sql`insert into contacts (name) values ('Nur Kunde') returning id`;
    await expect(verbinden(kunde!.id as string)).rejects.toThrow("kein Lieferant");
    amazon.einkaeufe = [einkauf(1, { pdfs: [testPdf("a"), testPdf("b")] })];
    await verbinden(kontakt!.id as string);
    await takt();
    await takt();
    expect((await belege()).map((b) => [b.filename, b.kontakt, b.invoice_number])).toEqual([
      ["Amazon-Rechnung-DE-1-1.pdf", "Amazon", ""],
      ["Amazon-Rechnung-DE-1-2.pdf", "Amazon", ""],
    ]);
  });

  it("prüft den Zugang beim Speichern, gibt ihn nie heraus und versucht einen widerrufenen nicht jede Minute", async () => {
    await expect(m.einkaufszugangSpeichern(ACTOR, { ...TESTZUGANG, refreshToken: "falsch", ab: AB })).rejects.toThrow("Amazon lehnt den Zugang ab");
    await expect(m.einkaufszugangSpeichern(ACTOR, { clientId: "x", ab: AB })).rejects.toThrow("Client-Secret");
    await verbinden();
    const uebersicht = await m.einkaufsuebersicht();
    expect(uebersicht.zugang).toMatchObject({ verbunden: true, keyHint: "…test" });
    expect(JSON.stringify(uebersicht)).not.toContain(TESTZUGANG.refreshToken);
    const [log] = await sql`select new_value::text as neu from audit_log where table_name = 'openbuch_amazon_einkauf' order by id desc limit 1`;
    expect(log!.neu).not.toContain(TESTZUGANG.clientSecret);
    amazon.gesperrt = true;
    expect((await takt()).fehler[0]).toContain("Amazon lehnt den Zugang ab");
    amazon.anfragen = [];
    expect(await takt()).toEqual({ neu: 0, fehler: [] });
    expect(amazon.anfragen).toEqual([]);
    await expect(m.einkaeufeAbrufen()).rejects.toThrow("Amazon lehnt den Zugang ab");
  });
});
