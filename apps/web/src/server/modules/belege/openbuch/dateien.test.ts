import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { pdfPageTexts } from "../pdf-seitentext.ts";
import { textPdf } from "../test-text-pdf.ts";

/* Mehrere Dateien an einem Beleg, Seiten bearbeiten und Aktionen für mehrere Belege */

/** PDF, dessen Seiten sich an ihrem Text erkennen lassen */
const pdf = (...seiten: string[]) => textPdf(seiten);
const texte = async (bytes: Uint8Array) => (await pdfPageTexts(bytes))!.pages.map((text) => text.trim());

describe.skipIf(!testDatabaseUrl)("Dateien und Seiten eines Belegs (Postgres)", () => {
  let belege: typeof import("../index.ts");
  let archiv: typeof import("../../archiv/index.ts");
  let speicher: typeof import("../../../storage.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("../index.ts");
    archiv = await import("../../archiv/index.ts");
    speicher = await import("../../../storage.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_beleg_dateien, openbuch_beleg_seiten, document_cancellations, journal_lines, journal_entries, document_splits,
      document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  const laden = async (filename: string, bytes: Uint8Array) => (await belege.uploadDocument(actor, { bytes, filename })).id;
  const beleg = async (id: string) => (await belege.getDocument(id))!.document;
  const dateien = (id: string) =>
    sql`select id, filename, nach_buchung from openbuch_beleg_dateien where document_id = ${id} order by hinzugefuegt_at, filename`;
  const namenIm = async (datei: object) => Object.keys(unzipSync(new Uint8Array(await new Response((datei as { strom: ReadableStream }).strom).arrayBuffer())));
  const zahl = async (tabelle: string) => Number((await sql.unsafe(`select count(*)::int as n from ${tabelle}`))[0]!.n);

  /** Angaben wie im Formular: ein Betrag zu 19 %, eine Position ohne Kategorie */
  async function ausfuellen(id: string, category: string | null = null) {
    await belege.updateDocument(actor, id, {
      supplierName: "Lieferant GmbH",
      supplierUstId: "",
      invoiceNumber: `R-${id.slice(0, 6)}`,
      documentDate: "2026-05-04",
      dueDate: null,
      payment: "privat",
      note: "",
      amounts: [{ taxRate: 1900, net: 100_00, tax: 19_00 }],
      positions: [{ category: category as "software", taxRate: 1900, net: 100_00, description: "" }],
    });
  }

  it("legt offene Belege zusammen: Einer bleibt, die Dateien der anderen hängen an ihm", async () => {
    const [a, b] = [await laden("a.pdf", pdf("S100")), await laden("b.pdf", pdf("S200"))];
    await belege.weitereDateienAnhaengen(actor, b, [{ bytes: pdf("S300"), filename: "c.pdf" }]);
    await belege.belegeZusammenlegen(actor, a, [a, b]);
    expect((await dateien(a)).map((d) => d.filename)).toEqual(["b.pdf", "c.pdf"]);
    expect(await belege.getDocument(b)).toBeNull();
    // Die Datei liegt schon am Beleg: Ein neuer Upload führt dorthin
    expect(await belege.uploadDocument(actor, { bytes: await speicherVon("b.pdf"), filename: "b.pdf" })).toEqual({ id: a, duplicate: true });
  });
  const speicherVon = async (filename: string) =>
    new Uint8Array(await speicher.loadFile((await sql`select sha256 from openbuch_beleg_dateien where filename = ${filename}`)[0]!.sha256));

  it("nimmt am gebuchten Beleg Dateien an, gibt sie aber nicht mehr her", async () => {
    const id = await laden("a.pdf", pdf("S100"));
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: pdf("S200"), filename: "vorher.pdf" }]);
    await ausfuellen(id, "software");
    await belege.bookDocument(actor, id);
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: pdf("S300"), filename: "nachher.pdf" }]);
    const da = await dateien(id);
    expect(da.map((d) => [d.filename, d.nach_buchung])).toEqual([
      ["vorher.pdf", false],
      ["nachher.pdf", true],
    ]);
    await expect(belege.weitereDateiEntfernen(actor, da[0]!.id as string)).rejects.toThrow("gebucht");
    await expect(sql`delete from openbuch_beleg_dateien where id = ${da[0]!.id}`).rejects.toThrow("gebuchten Belegs");
    await expect(belege.belegeZusammenlegen(actor, id, [await laden("x.pdf", pdf("S400"))])).rejects.toThrow("gebucht");
    // Im ZIP der Liste und im Jahresarchiv liegen alle drei
    const zip = await archiv.belegeZip({ status: "alle" } as never, new Date("2026-06-01T10:00:00Z"));
    expect("strom" in zip).toBe(true);
    const inhalt = new TextDecoder("latin1").decode(await new Response((zip as { strom: ReadableStream }).strom).arrayBuffer());
    expect(inhalt).toContain("Anlage-1.pdf");
    expect(inhalt).toContain("Anlage-2.pdf");
    const teile: Uint8Array[] = [];
    for await (const teil of archiv.exportYear(2026, new Date("2026-06-01T10:00:00Z"))) teile.push(teil);
    const jahr = new TextDecoder("latin1").decode(Buffer.concat(teile));
    expect(jahr).toContain("belege/weitere-dateien.csv");
    expect(jahr).toMatch(/belege\/weitere\/2026-05-04_Lieferant-GmbH_[0-9a-f]{8}_nachher\.pdf/);
    // Ebenso im DATEV-Belegpaket und im Export für die Betriebsprüfung, dort ohne Dateien nur die Liste
    const wahl = { year: 2026, zeitraum: "m5", modus: "vorschlag" } as const;
    const plan = await archiv.datevPaketPlan(wahl);
    const paket = await namenIm(await archiv.datevPaket({ ...wahl, teil: { ...plan.teile[0]!, stand: plan.stand } }));
    expect(paket.filter((name) => name.endsWith(".pdf"))).toHaveLength(3);
    const mai = { von: "2026-05-01", bis: "2026-05-31" };
    const pruefung = await namenIm(await archiv.zeitraumExport("pruefung", { ...mai, dateien: "1" }));
    expect(pruefung.filter((name) => name.startsWith("belege/weitere/"))).toHaveLength(2);
    const nurListen = await namenIm(await archiv.zeitraumExport("pruefung", mai));
    expect(nurListen.filter((name) => name.startsWith("belege/"))).toEqual(["belege/belege.csv", "belege/positionen.csv", "belege/weitere-dateien.csv"]);
  });

  it("behält die Dateien, wenn ein stornierter Beleg neu erfasst wird", async () => {
    const id = await laden("a.pdf", pdf("S100"));
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: pdf("S200"), filename: "anlage.pdf" }]);
    await ausfuellen(id, "software");
    await belege.bookDocument(actor, id);
    await belege.cancelDocument(actor, id, { reason: "Tippfehler" }, "2026-05-05");
    const neu = await belege.reenterDocument(actor, id);
    expect((await dateien(neu)).map((d) => d.filename)).toEqual(["anlage.pdf"]);
  });

  it("ordnet Seiten aus zwei Dateien neu und trennt einen zweiten Beleg ab", async () => {
    const id = await laden("scan.pdf", pdf("S101", "S102", "S103"));
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: pdf("S201"), filename: "seite2.pdf" }]);
    await ausfuellen(id);
    const alt = await beleg(id);
    const vorlage = await belege.seitenVorlage(actor, id);
    expect(vorlage.quellen.map((q) => [q.name, q.seiten])).toEqual([
      ["scan.pdf", 3],
      ["seite2.pdf", 1],
    ]);
    const zweite = vorlage.quellen[1]!.id;
    const neue = await belege.seitenSpeichern(actor, {
      id,
      version: vorlage.version,
      gruppen: [
        [
          { quelle: zweite, seite: 1, drehung: 0 },
          { quelle: "beleg", seite: 1, drehung: 90 },
        ],
        [{ quelle: "beleg", seite: 3, drehung: 0 }],
      ],
    });
    expect(neue).toHaveLength(1);
    const jetzt = await beleg(id);
    expect(jetzt.sha256).not.toBe(alt.sha256);
    expect(await texte(new Uint8Array(await speicher.loadFile(jetzt.sha256)))).toEqual(["S201", "S101"]);
    expect(await texte(new Uint8Array(await speicher.loadFile((await beleg(neue[0]!)).sha256)))).toEqual(["S103"]);
    // Angaben bleiben, die weitere Datei steckt jetzt im Beleg, die Originale sind noch da
    expect(jetzt).toMatchObject({ supplierName: "Lieferant GmbH", gross: 119_00, filename: "scan.pdf" });
    expect(await dateien(id)).toHaveLength(0);
    const originale = await sql`select id, quelle_filename, quelle_sha256 from openbuch_beleg_seiten where document_id = ${id} order by quelle_filename`;
    expect(originale.map((o) => o.quelle_filename)).toEqual(["scan.pdf", "seite2.pdf"]);
    expect((await belege.belegOriginalLaden(originale[0]!.id as string))!.bytes.byteLength).toBeGreaterThan(0);
    expect(await belege.uploadDocument(actor, { bytes: new Uint8Array(await speicher.loadFile(alt.sha256)), filename: "scan.pdf" })).toMatchObject({
      duplicate: true,
    });
    // Veralteter Stand
    await expect(belege.seitenSpeichern(actor, { id, version: vorlage.version, gruppen: [[{ quelle: "beleg", seite: 1, drehung: 0 }]] })).rejects.toThrow(
      "geändert",
    );
  });

  /** Ein Beleg aus der ersten Seite von scan.pdf, dessen Upload nur noch als Original gespeichert ist */
  async function zusammengestellt() {
    const id = await laden("scan.pdf", pdf("S101", "S102"));
    const upload = (await beleg(id)).sha256;
    const { version } = await belege.seitenVorlage(actor, id);
    await belege.seitenSpeichern(actor, { id, version, gruppen: [[{ quelle: "beleg", seite: 1, drehung: 0 }]] });
    return { id, upload };
  }
  const originale = async (id: string) =>
    (await sql`select quelle_sha256 as s from openbuch_beleg_seiten where document_id = ${id} order by quelle_filename`).map((o) => o.s as string);
  const gespeichert = async (sha256: string) =>
    speicher.loadFile(sha256).then(
      () => true,
      () => false,
    );

  it("Zusammenlegen: Das Original eines zusammengestellten Belegs wandert mit und geht erst mit der Datei", async () => {
    const { id: b, upload } = await zusammengestellt();
    const a = await laden("a.pdf", pdf("S100"));
    await belege.belegeZusammenlegen(actor, a, [a, b]);
    expect(await originale(a)).toEqual([upload]);
    expect(await gespeichert(upload)).toBe(true);
    // Auch noch einmal bearbeitet zählt der Upload, nicht das PDF dazwischen
    const { version, quellen } = await belege.seitenVorlage(actor, a);
    await belege.seitenSpeichern(actor, { id: a, version, gruppen: [quellen.map((q) => ({ quelle: q.id, seite: 1, drehung: 0 as const }))] });
    expect(await originale(a)).toContain(upload);
    await belege.deleteDocument(actor, a);
    expect(await gespeichert(upload)).toBe(false);
  });

  it("Aufteilen: Jeder neue Beleg behält den Upload, auch wenn der erste gelöscht wird", async () => {
    const id = await laden("scan.pdf", pdf("S101", "S102", "S103"));
    const upload = (await beleg(id)).sha256;
    const seite = (nr: number) => [{ quelle: "beleg" as const, seite: nr, drehung: 0 as const }];
    const aufteilen = async (von: string, gruppen: ReturnType<typeof seite>[]) =>
      belege.seitenSpeichern(actor, { id: von, version: (await belege.seitenVorlage(actor, von)).version, gruppen });
    // Erst eine Seite weglassen, dann das zusammengestellte PDF teilen
    await aufteilen(id, [[...seite(1), ...seite(2)]]);
    const zwischen = (await beleg(id)).sha256;
    const [neu] = await aufteilen(id, [seite(1), seite(2)]);
    expect([await originale(id), await originale(neu!)]).toEqual([[upload], [upload]]);
    expect(await gespeichert(zwischen)).toBe(false);
    await belege.deleteDocument(actor, id);
    expect(await gespeichert(upload)).toBe(true);
    expect(await belege.uploadDocument(actor, { bytes: new Uint8Array(await speicher.loadFile(upload)), filename: "scan.pdf" })).toEqual({
      id: neu,
      duplicate: true,
    });
  });

  it("Aufteilen scheitert ganz: Der Beleg behält Datei und Seiten", async () => {
    const id = await laden("scan.pdf", pdf("S101", "S102"));
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: pdf("S900"), filename: "x.pdf" }]);
    const davor = await beleg(id);
    await sql`create or replace function test_kein_zweiter() returns trigger language plpgsql as $$ begin raise exception 'voll'; end $$`;
    await sql`create trigger test_kein_zweiter before insert on documents for each row execute function test_kein_zweiter()`;
    try {
      const { version } = await belege.seitenVorlage(actor, id);
      const gruppen = [1, 2].map((seite) => [{ quelle: "beleg" as const, seite, drehung: 0 as const }]);
      await expect(belege.seitenSpeichern(actor, { id, version, gruppen })).rejects.toThrow();
    } finally {
      await sql`drop trigger test_kein_zweiter on documents`;
    }
    expect((await beleg(id)).sha256).toBe(davor.sha256);
    expect(await dateien(id)).toHaveLength(1);
    expect(await originale(id)).toEqual([]);
    expect(await texte(new Uint8Array(await speicher.loadFile(davor.sha256)))).toEqual(["S101", "S102"]);
  });

  it("nimmt für die Seiten höchstens 60 MB und liest vorher keine der Dateien", async () => {
    const id = await laden("scan.pdf", pdf("S101"));
    const { version } = await belege.seitenVorlage(actor, id);
    // Zwei Dateien zu je 40 MB, deren Inhalt fehlt: Läse OpenBuch sie, wäre das ein anderer Fehler
    await sql`insert into openbuch_beleg_dateien (document_id, sha256, filename, mime_type, size)
      select ${id}, md5(n::text) || md5(n::text), n || '.pdf', 'application/pdf', ${40 * 1024 * 1024} from generate_series(1, 2) n`;
    const blatt = (quelle: string) => ({ quelle, seite: 1, drehung: 0 as const });
    const grosse = (await dateien(id)).map((d) => blatt(d.id as string));
    await expect(belege.seitenSpeichern(actor, { id, version, gruppen: [grosse] })).rejects.toThrow("größer als 60 MB");
    // Dateien, von denen keine Seite gebraucht wird, zählen nicht
    await belege.seitenSpeichern(actor, { id, version, gruppen: [[blatt("beleg")]] });
    expect(await originale(id)).toHaveLength(3);
  });

  it("macht aus einer angehängten Rechnung wieder einen eigenen Beleg, auch aus einem gebuchten", async () => {
    const id = await laden("a.pdf", pdf("S100"));
    await belege.weitereDateienAnhaengen(actor, id, [
      { bytes: pdf("S200"), filename: "fremd.pdf" },
      { bytes: pdf("S300"), filename: "auch-fremd.pdf" },
    ]);
    const datei = async (name: string) => (await dateien(id)).find((d) => d.filename === name)!.id as string;
    const erster = await belege.weitereDateiAlsBeleg(actor, await datei("fremd.pdf"));
    expect(await beleg(erster)).toMatchObject({ filename: "fremd.pdf", status: "neu" });
    expect((await dateien(id)).map((d) => d.filename)).toEqual(["auch-fremd.pdf"]);

    await ausfuellen(id, "software");
    await belege.bookDocument(actor, id);
    const angehaengt = await datei("auch-fremd.pdf");
    const zweiter = await belege.weitereDateiAlsBeleg(actor, angehaengt);
    expect(await texte(new Uint8Array(await speicher.loadFile((await beleg(zweiter)).sha256)))).toEqual(["S300"]);
    // Am gebuchten Beleg bleibt die Datei, ein zweites Mal entsteht nichts
    expect(await dateien(id)).toHaveLength(1);
    await expect(belege.weitereDateiAlsBeleg(actor, angehaengt)).rejects.toThrow("schon als eigenen Beleg");
  });

  it("fügt ein Foto als Seite an und lehnt gebuchte Belege ab", async () => {
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) =>
      c.charCodeAt(0),
    );
    const id = await laden("a.pdf", pdf("S100"));
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: png, filename: "foto.png" }]);
    const { version, quellen } = await belege.seitenVorlage(actor, id);
    const gruppe = quellen.map((q) => ({ quelle: q.id, seite: 1, drehung: 0 as const }));
    await belege.seitenSpeichern(actor, { id, version, gruppen: [gruppe] });
    expect(await texte(new Uint8Array(await speicher.loadFile((await beleg(id)).sha256)))).toEqual(["S100", ""]);
    await ausfuellen(id, "software");
    await belege.bookDocument(actor, id);
    await expect(belege.seitenVorlage(actor, id)).rejects.toThrow("nicht gebucht");
  });

  it("setzt Kategorien, legt ab und löscht mehrere; was nicht geht, bleibt mit Grund stehen", async () => {
    const ids = [await laden("a.pdf", pdf("S100")), await laden("b.pdf", pdf("S200")), await laden("c.pdf", pdf("S300"))];
    await ausfuellen(ids[0]!);
    await ausfuellen(ids[1]!, "hardware");
    const gesetzt = await belege.belegeSammeln(actor, ids, { aktion: "kategorie", category: "software" });
    expect(gesetzt).toMatchObject({ erledigt: 2, offen: [{ name: "c.pdf" }] });
    expect((await sql`select distinct category from document_splits`).map((z) => z.category)).toEqual(["software"]);
    await belege.bookDocument(actor, ids[0]!);
    expect(await belege.belegeSammeln(actor, [ids[2]!], { aktion: "ablegen", grund: "" })).toEqual({ erledigt: 1, offen: [] });
    await belege.weitereDateienAnhaengen(actor, ids[1]!, [{ bytes: pdf("S400"), filename: "d.pdf" }]);
    const geloescht = await belege.belegeSammeln(actor, ids, { aktion: "loeschen" });
    expect(geloescht.erledigt).toBe(2);
    expect(geloescht.offen).toEqual([{ name: "Lieferant GmbH", grund: expect.stringContaining("gebucht") as string }]);
    expect(await zahl("documents")).toBe(1);
    expect(await zahl("openbuch_beleg_dateien")).toBe(0);
  });
});
