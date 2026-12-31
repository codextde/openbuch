import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schliessePdfLeser } from "../../../pdf-leser.ts";
import { testPng } from "../../../test-bilder.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { scanPdf, textPdf } from "../../belege/test-text-pdf.ts";

const WOERTER = "Gesamtbetrag Tischlerei Ahrens Regalmontage Dezember Rechnungsnummer".split(" ");
/** Eine Zeile Text auf einem Bild von 1000 × 500 Pixeln */
const TABELLE = [
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
  "1\t1\t0\t0\t0\t0\t0\t0\t1000\t500\t-1\t",
  ...WOERTER.map((wort, i) => `5\t1\t1\t1\t1\t${i + 1}\t${100 * i}\t250\t90\t50\t95\t${wort}`),
].join("\n");

/** Scans und Fotos liest ein eigener Dienst; hier antwortet ein Nachbau auf 127.0.0.1 */
describe.skipIf(!testDatabaseUrl)("Texterkennung für Scans und Fotos (Postgres)", () => {
  let sql: postgres.Sql;
  let dienst: Server;
  let texterkennung: typeof import("./texterkennung.ts");
  let belege: typeof import("../../belege/index.ts");
  let storeFile: typeof import("../../../storage.ts").storeFile;
  const anfragen: { pfad: string; bytes: number }[] = [];
  const antwort = { gesund: 200, seite: 200, abbruch: false, tabelle: (_nr: number) => TABELLE, vorher: async () => {} };

  async function bediene(req: IncomingMessage, res: ServerResponse) {
    const teile: Buffer[] = [];
    for await (const teil of req as AsyncIterable<Buffer>) teile.push(teil);
    if (req.url === "/gesund") return res.writeHead(antwort.gesund).end("ok");
    const nr = anfragen.push({ pfad: req.url!, bytes: Buffer.concat(teile).byteLength });
    await antwort.vorher();
    if (antwort.abbruch) return req.socket.destroy();
    res.writeHead(antwort.seite).end(antwort.seite === 200 ? antwort.tabelle(nr) : "geht nicht");
  }

  beforeAll(async () => {
    dienst = createServer((req, res) => void bediene(req, res));
    await new Promise<void>((fertig) => dienst.listen(0, "127.0.0.1", fertig));
    vi.stubEnv("TEXTERKENNUNG_URL", `http://127.0.0.1:${(dienst.address() as AddressInfo).port}`);
    sql = await setupTestDb();
    texterkennung = await import("./texterkennung.ts");
    belege = await import("../../belege/index.ts");
    ({ storeFile } = await import("../../../storage.ts"));
  }, 60_000);

  afterAll(async () => {
    schliessePdfLeser();
    vi.unstubAllEnvs();
    dienst.close();
    await sql?.end();
  });

  beforeEach(async () => {
    await texterkennung.runDueTexterkennung();
    await leeren(
      sql,
    )`truncate openbuch_erkannte_seiten, openbuch_texterkennung, openbuch_beleg_seiten, file_texts, document_splits, document_amounts, documents, audit_log, audit_chain, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    anfragen.length = 0;
    Object.assign(antwort, { gesund: 200, seite: 200, abbruch: false, tabelle: (_nr: number) => TABELLE, vorher: async () => {} });
  });

  const hochladen = async (bytes: Uint8Array, filename: string, ocrText?: string) =>
    (await belege.uploadDocument("system:test", { bytes, filename }, ocrText ? { ocrText } : {})).id;
  /** Der Upload stößt die Erkennung nur an; ein zweiter Aufruf wartet auf denselben Lauf */
  const fertig = () => texterkennung.runDueTexterkennung();
  const text = async (id: string) => (await sql`select source, text from file_texts where document_id = ${id}`)[0];
  const stand = async (id: string) => (await sql`select stand, versuche from openbuch_texterkennung where document_id = ${id}`)[0];
  /** Was die Vorschau als Text einer Seite bekommt */
  const vorschau = async (id: string, seite: number) => texterkennung.mitErkanntemText(id, seite, await belege.belegSeitentext("test", id, seite));
  const spaeter = () => sql`update openbuch_texterkennung set begonnen_at = begonnen_at - interval '2 hours'`;

  it("liest einen Scan nach dem Upload: Wörter mit ihrer Lage in Punkt der Seite und Text für die Suche", async () => {
    const id = await hochladen(scanPdf(), "scan.pdf");
    await fertig();
    expect(anfragen).toHaveLength(1);
    expect(anfragen[0]!.bytes).toBeGreaterThan(1000);
    const seite = await vorschau(id, 1);
    // Die Seite misst 595 × 85 Punkt, das erkannte Bild 1000 × 500 Pixel
    expect(seite).toMatchObject({ width: 595, height: 85 });
    expect(seite !== "ausgelastet" && seite?.lines[0]?.words[1]).toEqual({ text: "Tischlerei", x: 59.5, y: 42.5, width: 53.6, height: 8.5 });
    expect(await text(id)).toMatchObject({ source: "texterkennung", text: WOERTER.join(" ") });
    expect(await belege.documentIdsByText("Regalmontage")).toEqual([id]);
    expect(await belege.belegSuche("test", id, "tischlerei ahrens")).toMatchObject({ hits: [{ page: 1, boxes: [{ x: 59.5 }, { x: 119 }] }] });
    expect(await belege.belegText(id)).toBe(WOERTER.join(" "));
    // Fertig ist fertig
    await spaeter();
    await fertig();
    expect(anfragen).toHaveLength(1);
  });

  it("liest auch ein Foto; ein PDF mit Text bleibt, wie es ist", async () => {
    const foto = await hochladen(testPng(400, 300), "foto.png");
    const pdf = await hochladen(textPdf(["Wartung der Heizungsanlage im Objekt Nordflügel laut Auftrag vom Oktober."]), "text.pdf");
    await fertig();
    expect(anfragen).toHaveLength(1);
    expect(await vorschau(foto, 1)).toMatchObject({ width: 1000, height: 500 });
    expect(await stand(pdf)).toBeUndefined();
    expect(await text(pdf)).toMatchObject({ source: "pdf-textebene" });
  });

  it("überschreibt mitgeschickten OCR-Text nicht, kennt danach aber die Lage der Wörter", async () => {
    const id = await hochladen(testPng(410, 300), "archiv.png", "Text aus dem Dokumentenarchiv");
    await fertig();
    expect(await text(id)).toMatchObject({ source: "api-ocr", text: "Text aus dem Dokumentenarchiv" });
    expect(await vorschau(id, 1)).toMatchObject({ lines: [{ words: WOERTER.map((wort) => ({ text: wort })) }] });
  });

  it("wartet, solange der Dienst fehlt, und zählt das nicht als Versuch", async () => {
    antwort.gesund = 503;
    const id = await hochladen(testPng(420, 300), "wartet.png");
    expect(await fertig()).toMatchObject({ gelesen: 0, dienstFehlt: true });
    expect(await stand(id)).toBeUndefined();
    // Die Vorschau wartet nicht auf einen Dienst, der eben nicht geantwortet hat
    expect(await vorschau(id, 1)).toBeNull();
    antwort.gesund = 200;
    expect(await fertig()).toMatchObject({ gelesen: 1, dienstFehlt: false });
  });

  it("versucht es dreimal mit Abstand und gibt dann auf", async () => {
    antwort.seite = 422;
    const id = await hochladen(testPng(430, 300), "kaputt.png");
    await fertig();
    expect(await stand(id)).toMatchObject({ stand: "offen", versuche: 1 });
    // Gleich danach noch nicht wieder
    await fertig();
    expect(anfragen).toHaveLength(1);
    await spaeter();
    await fertig();
    await spaeter();
    expect(await fertig()).toMatchObject({ gelesen: 0, aufgegeben: 1 });
    expect(await stand(id)).toMatchObject({ stand: "aufgegeben", versuche: 3 });
    await spaeter();
    await fertig();
    expect(anfragen).toHaveLength(3);
    expect(await vorschau(id, 1)).toBeNull();
  });

  it.each([
    ["ausgelastet ist", { seite: 503 }],
    ["mittendrin wegbricht", { abbruch: true }],
  ])("zählt keinen Versuch und hört auf, wenn der Dienst %s: Den Beleg hat niemand gelesen", async (_name, stoerung) => {
    const alt = await hochladen(testPng(431, 300), "alt.png");
    await fertig();
    const zuvor = anfragen.length;
    antwort.seite = 422;
    const zweiter = await hochladen(testPng(432, 300), "zweiter-versuch.png");
    await fertig();
    expect(await stand(zweiter)).toMatchObject({ versuche: 1 });
    await spaeter();
    Object.assign(antwort, { seite: 200, ...stoerung });
    const neu = await hochladen(testPng(433, 300), "neu.png");
    for (const _ of [1, 2, 3, 4]) expect(await fertig()).toMatchObject({ gelesen: 0, aufgegeben: 0, dienstFehlt: true });
    // Der neueste stand immer vorn, und nach der ersten Absage kam keiner mehr dran
    expect(await stand(neu)).toBeUndefined();
    expect(await stand(zweiter)).toMatchObject({ stand: "offen", versuche: 1 });
    await sql`update documents set uploaded_at = now() + interval '1 hour' where id = ${zweiter}`;
    await fertig();
    expect(await stand(zweiter)).toMatchObject({ stand: "offen", versuche: 1 });
    Object.assign(antwort, { seite: 200, abbruch: false });
    await fertig();
    expect([await stand(alt), await stand(zweiter), await stand(neu)].map((s) => s?.stand)).toEqual(["fertig", "fertig", "fertig"]);
    expect(anfragen.length).toBeGreaterThan(zuvor);
  });

  const andereTabelle = TABELLE.replace("Tischlerei", "Schreinerei");
  /** Dreht die einzige Seite, wie es der Editor der Seiten speichert */
  const drehen = async (id: string) => {
    const { version } = await belege.seitenVorlage("test", id);
    await belege.seitenSpeichern("system:test", { id, version, gruppen: [[{ quelle: "beleg", seite: 1, drehung: 90 }]] });
  };

  it("liest neu, wenn sich die Seiten eines Belegs ändern", async () => {
    const id = await hochladen(scanPdf(), "scan.pdf");
    await fertig();
    antwort.tabelle = () => andereTabelle;
    await drehen(id);
    await fertig();
    expect(await text(id)).toMatchObject({ text: expect.stringContaining("Schreinerei") });
    expect(await vorschau(id, 1)).toMatchObject({ width: 85, height: 595 });
    expect(await belege.documentIdsByText("Tischlerei")).toEqual([]);
  });

  it("behält nichts aus der alten Datei, wenn sich die Seiten mitten im Lesen ändern", async () => {
    antwort.tabelle = (nr) => (nr === 1 ? TABELLE : andereTabelle);
    antwort.vorher = async () => {
      if (anfragen.length > 1) return;
      const [{ document_id }] = (await sql`select document_id from openbuch_texterkennung`) as unknown as [{ document_id: string }];
      await drehen(document_id);
      // Als stünde der Eintrag für die neue Datei schon, bevor die Antwort zur alten kommt
      await sql`insert into openbuch_texterkennung (document_id) values (${document_id}) on conflict do nothing`;
    };
    const id = await hochladen(scanPdf(), "scan.pdf");
    await fertig();
    await vi.waitFor(async () => expect(await text(id)).toMatchObject({ text: expect.stringContaining("Schreinerei") }), { timeout: 60_000 });
    expect(await vorschau(id, 1)).toMatchObject({ width: 85, height: 595 });
  });

  it("nimmt einen Beleg auf, der während eines Laufs dazukommt, und liest nie zwei zugleich", async () => {
    const stand = { zugleich: 0, hoechstens: 0, weitere: "" };
    antwort.vorher = async () => {
      stand.hoechstens = Math.max(stand.hoechstens, ++stand.zugleich);
      if (!stand.weitere) stand.weitere = await hochladen(testPng(450, 300), "zweiter.png");
      stand.zugleich--;
    };
    await hochladen(testPng(440, 300), "erster.png");
    await fertig();
    await vi.waitFor(async () => expect((await sql`select 1 from openbuch_texterkennung where stand = 'fertig'`).length).toBe(2));
    expect(stand.hoechstens).toBe(1);
  });

  it("liest einen alten Scan gleich, wenn ihn jemand öffnet, vor allen neueren", async () => {
    const alt = async (bytes: Uint8Array, tage: number) => {
      const sha = await storeFile(bytes);
      const [zeile] = await sql`insert into documents (supplier_name, filename, mime_type, size, sha256, uploaded_at)
        values ('', 'alt.png', 'image/png', ${bytes.byteLength}, ${sha}, now() - make_interval(days => ${tage})) returning id`;
      return zeile!.id as string;
    };
    await alt(testPng(470, 300), 1);
    const geoeffnet = await alt(testPng(480, 300), 300);
    const reihenfolge: string[] = [];
    antwort.vorher = async () => {
      reihenfolge.push((await sql`select document_id from openbuch_texterkennung where stand = 'offen'`)[0]!.document_id);
    };
    // „ausgelastet“ heißt für die Vorschau: gleich noch einmal fragen
    expect(await vorschau(geoeffnet, 1)).toBe("ausgelastet");
    await vi.waitFor(async () => expect(await vorschau(geoeffnet, 1)).toMatchObject({ width: 1000 }), { timeout: 20_000 });
    await fertig();
    expect(reihenfolge).toHaveLength(2);
    expect(reihenfolge[0]).toBe(geoeffnet);
  });

  it("geht mit dem Beleg: Gelöscht ist auch, was erkannt wurde", async () => {
    const id = await hochladen(testPng(460, 300), "weg.png");
    await fertig();
    await belege.deleteDocument("system:test", id);
    expect(await sql`select 1 from openbuch_erkannte_seiten`).toHaveLength(0);
    expect(await sql`select 1 from file_texts`).toHaveLength(0);
  });
});
