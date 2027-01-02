import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pleoClient } from "@haben/import";
import { PLEO_FIRMA, type PleoAttrappe, pleoAttrappe, pleoFetch, type PleoTestbeleg, type PleoTestbuchung } from "@haben/import/pleo-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Pleo gegen Postgres: Rückfrage, Umsätze, Guthaben und Belege. Die Lesart der Beträge prüft packages/import/src/openbuch/pleo.test.ts */

/** Mittags: Dann ist der Tag in UTC und nach deutscher Zeit derselbe */
const HEUTE = new Date(new Date().setUTCHours(12, 0, 0, 0));
const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString();
const START = vor(20).slice(0, 10);
const jpeg = (nummer: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nummer]);

const kauf = (id: string, betrag: number, tage: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => ({
  ...{ id, family: "CARD_PURCHASE", subFamily: "ONLINE", wirkung: betrag, settledAt: vor(tage), haendler: "Büro Lindner" },
  ...teile,
});
const beleg = (id: string, buchung: string, tage: number, teile: Partial<PleoTestbeleg> = {}): PleoTestbeleg => ({
  ...{ id, buchung, createdAt: vor(tage), mimeType: "image/jpeg", bytes: jpeg(Number(id.slice(1))) },
  ...teile,
});

describe.skipIf(!testDatabaseUrl)("Pleo (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  // let: was Pleo gerade liefert
  let pleo: PleoAttrappe = pleoAttrappe();
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    psp.pleoZugriff.client = ({ schluessel }) => pleoClient({ zugang: schluessel, fetch: pleoFetch(pleo), sleep: async () => {} });
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(() => {
    pleo.anfragen.length = 0;
  });

  const verbinden = (config = { belege: true }, schluessel = pleo.schluessel) =>
    psp.speichereVerbindung(actor, { provider: "pleo", name: "Pleo", eingabe: { schluessel }, config, fetchFrom: START, rhythmus: "taeglich" });
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.provider === "pleo")!;
  // let: Jeder Abruf hat seine eigene Zeit, wie im Betrieb
  let jetzt = HEUTE.getTime();
  const abrufen = async () => {
    jetzt += 60_000;
    return psp.abrufen(actor, (await verbindung()).id, new Date(jetzt));
  };
  const umsaetze = async () =>
    (await sql`select amount::int as amount, counterparty_name as name, purpose from bank_transactions order by booking_date, amount`) as unknown as {
      amount: number;
      name: string;
      purpose: string;
    }[];
  const belege = async () =>
    (await sql`select b.datei_id as id, b.hinweis, d.filename, d.status, (select u.amount::int from openbuch_beleg_umsatz z join bank_transactions u on u.id = z.transaction_id
        where z.document_id = d.id) as umsatz from openbuch_anbieter_belege b left join documents d on d.id = b.document_id order by b.datei_id`) as unknown as {
      id: string;
      hinweis: string;
      filename: string | null;
      umsatz: number | null;
    }[];

  it("nennt am Feld, was dem Schlüssel fehlt, und legt ihn verschlüsselt ab", async () => {
    await expect(verbinden(undefined, "mit Leerzeichen drin")).rejects.toMatchObject({ felder: ["schluessel"] });
    await expect(verbinden(undefined, "falscher-schluessel")).rejects.toMatchObject({
      felder: ["schluessel"],
      message: expect.stringContaining("Invalid API key"),
    });
    pleo = pleoAttrappe({ rechte: ["accounting-entries:read"] });
    await expect(verbinden()).rejects.toThrow("Missing scope company-balance:read");
    pleo = pleoAttrappe({ vorzeichen: "plus" });
    await verbinden();
    expect(await verbindung()).toMatchObject({ accountId: PLEO_FIRMA, keyHint: pleo.schluessel.slice(-4), karte: null });
    const [{ ciphertext }] = (await sql`select ciphertext from psp_connections`) as unknown as [{ ciphertext: Uint8Array }];
    expect(Buffer.from(ciphertext).toString("utf8")).not.toContain(pleo.schluessel);
    expect(await sql`select 1 from audit_log where new_value::text like ${`%${pleo.schluessel}%`}`).toHaveLength(0);
  });

  it("zeigt erst die neuesten Buchungen und übernimmt vor der Antwort nichts", async () => {
    pleo.buchungen = [kauf("b1", -1_190, 10), kauf("b2", -2_380, 9)];
    pleo.guthaben = 46_430;
    pleo.belege = [beleg("r1", "b1", 10)];
    const ergebnis = await abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 0, complete: false });
    expect(ergebnis.messages.join()).toContain("2 Buchungen warten auf deine Antwort");
    const { karte, naechsterAbrufAb, id } = await verbindung();
    // Nur Käufe belegen nichts: Alle Lesarten stehen zur Wahl, keine ist vorausgewählt
    expect(karte).toMatchObject({ guthaben: { betrag: 46_430 }, inOpenBuch: null, frage: { vorausgewaehlt: false, belegt: null } });
    expect(karte!.frage!.antworten.map((a) => [a.lesart, a.zeilen.map((z) => z.betrag)])).toEqual([
      ["plus", [-2_380, -1_190]],
      ["ohne", [-2_380, -1_190]],
      ["minus", [2_380, 1_190]],
    ]);
    expect([naechsterAbrufAb, await umsaetze(), await belege()]).toEqual([START, [], []]);
    expect((await sql`select ergebnis from abruf_laeufe where verbindung_id = ${id} order by gestartet_am desc limit 1`)[0]!.ergebnis).toBe("teilweise");
  });

  it("übernimmt nach der Antwort Umsätze und Belege und errechnet den Anfangsbestand aus dem Guthaben", async () => {
    await psp.bestaetigeRichtung(actor, "pleo", PLEO_FIRMA, "plus");
    const ergebnis = await abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 2, complete: true });
    expect(ergebnis.messages.join(" ")).toMatch(/500,00.*1 neuer Beleg unter „Zu prüfen“\./);
    expect(await umsaetze()).toEqual([
      { amount: -1_190, name: "Büro Lindner", purpose: "Kartenzahlung" },
      { amount: -2_380, name: "Büro Lindner", purpose: "Kartenzahlung" },
    ]);
    expect((await verbindung()).karte).toMatchObject({ frage: null, guthaben: { betrag: 46_430 }, inOpenBuch: 46_430 });
    expect(await belege()).toMatchObject([{ id: "r1", hinweis: "", umsatz: -1_190 }]);
    expect((await belege())[0]!.filename).toMatch(/^\d{4}-\d\d-\d\d Büro Lindner Pleo\.jpe?g$/);
  });

  it("holt dieselben Umsätze und Belege nicht zweimal, auch nicht nach Löschen und neuem Verbinden", async () => {
    expect(await abrufen()).toMatchObject({ error: null, added: 0 });
    await sql`delete from documents`;
    await psp.entferneVerbindung(actor, (await verbindung()).id);
    await verbinden();
    expect(await abrufen()).toMatchObject({ error: null, added: 0 });
    expect(await umsaetze()).toHaveLength(2);
    expect(await belege()).toMatchObject([{ id: "r1", filename: null }]);
  });

  it("nimmt Belege später dazu: Auslagen ohne Umsatz, ein Ersatzbeleg ohne Vorsteuer, Wartendes erst, wenn es gebucht ist", async () => {
    pleo.buchungen.push(
      kauf("b3", -500, 3, { status: "PENDING" }),
      kauf("b4", -700, 2, { family: "OUT_OF_POCKET", subFamily: null, haendler: "Bahnhof" }),
      kauf("b5", -900, 2),
      kauf("b6", -100, 2, { status: "CANCELLED" }),
      kauf("b7", -100, 40),
    );
    pleo.guthaben -= 900;
    const createdAt = new Date(jetzt + 1_000).toISOString();
    pleo.belege.push(
      beleg("r3", "b3", 0, { createdAt }),
      beleg("r4", "b4", 0, { createdAt }),
      beleg("r5", "b5", 0, { createdAt, source: "LOST_RECEIPT" }),
      beleg("r6", "b6", 0, { createdAt }),
      beleg("r7", "b7", 0, { createdAt }),
      beleg("r8", "b5", 0, { createdAt, mimeType: "image/gif", bytes: new TextEncoder().encode("GIF89a") }),
      beleg("r9", "gibt-es-nicht", 0, { createdAt }),
    );
    expect(await abrufen()).toMatchObject({ error: null, added: 1 });
    expect(await belege()).toMatchObject([
      { id: "r1" },
      { id: "r4", hinweis: "", umsatz: null, filename: expect.stringContaining("Bahnhof") },
      { id: "r5", hinweis: "", umsatz: -900, filename: expect.stringContaining("Ersatzbeleg") },
      { id: "r6", hinweis: expect.stringContaining("storniert"), filename: null },
      { id: "r7", hinweis: "Die Buchung liegt vor dem Beginn des Abrufs.", filename: null },
      { id: "r8", hinweis: expect.stringContaining("Erlaubt sind"), filename: null },
      { id: "r9", hinweis: expect.stringContaining("nicht mehr"), filename: null },
    ]);
    const [{ ersatz }] = (await sql`select count(*)::int as ersatz from openbuch_eigenbelege e join documents d on d.sha256 = e.pruefsumme`) as unknown as [
      { ersatz: number },
    ];
    expect(ersatz).toBe(1);

    pleo.buchungen.find((b) => b.id === "b3")!.status = "COMPLETED";
    pleo.guthaben -= 500;
    expect(await abrufen()).toMatchObject({ added: 1 });
    expect((await belege()).find((b) => b.id === "r3")).toMatchObject({ umsatz: -500 });
  });

  it("holt ohne den Schalter keine Belege", async () => {
    const { id } = await verbindung();
    await psp.speichereVerbindung(actor, { ...{ id, provider: "pleo", name: "Pleo", config: { belege: false } }, fetchFrom: START, rhythmus: "taeglich" });
    pleo.belege.push(beleg("r10", "b2", 1));
    pleo.anfragen.length = 0;
    await abrufen();
    expect(pleo.anfragen.filter((a) => a.includes("receipts"))).toEqual([]);
    expect((await belege()).map((b) => b.id)).not.toContain("r10");
  });

  it("fragt wieder, wenn eine Aufladung der Antwort widerspricht, und übernimmt dann nichts", async () => {
    await sql`update openbuch_karten_konten set lesart = 'minus', lesart_belegt = false`;
    pleo.buchungen.push(kauf("b20", 20_000, 0, { family: "WALLET", subFamily: "LOAD", settledAt: new Date(jetzt + 1_000).toISOString() }));
    const vorher = await umsaetze();
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    expect((await verbindung()).karte!.frage).toMatchObject({
      vorausgewaehlt: true,
      antworten: [{ lesart: "plus", dagegen: 0 }, {}],
      anlass: expect.stringContaining("passen nicht"),
    });
    expect(await umsaetze()).toEqual(vorher);
    // Die Frage von eben bleibt samt Anlass stehen, bis jemand antwortet
    await abrufen();
    expect((await verbindung()).karte!.frage!.anlass).toContain("passen nicht");
  });

  it("fragt nach einer einzelnen Buchung, wenn sich das Guthaben bei belegter Richtung andersherum bewegt", async () => {
    await psp.bestaetigeRichtung(actor, "pleo", PLEO_FIRMA, "plus");
    pleo.guthaben += 20_000;
    expect(await abrufen()).toMatchObject({ error: null, added: 1 });
    // Ab hier nennt Pleo den Kauf mit Minus, das Guthaben sinkt: Gelesen wie bestätigt wäre er ein Eingang
    pleo.buchungen.push(kauf("b21", 4_000, 0, { settledAt: new Date(jetzt + 1_000).toISOString() }));
    pleo.guthaben -= 4_000;
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    expect((await verbindung()).karte).toMatchObject({
      frage: null,
      wartend: [{ braucht: "einzeln", ids: ["b21"], grund: expect.stringContaining("andersherum") }],
    });
    await psp.beantworteBuchungen(actor, "pleo", PLEO_FIRMA, { ids: ["b21"], richtung: -1 });
    expect(await abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect((await verbindung()).karte).toMatchObject({ wartend: [], inOpenBuch: pleo.guthaben });
  });
});
