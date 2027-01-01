import type { PageText, SearchResult } from "@speicherstadt/pdf";
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { isReadOnly, withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { erkannteSeiten, texterkennung as t } from "../../../db/openbuch/texterkennung.ts";
import { jeFirma } from "../../../firmen/kontext.ts";
import { mitPdf } from "../../../pdf-leser.ts";
import { seitenSchlange } from "../../../seiten-schlange.ts";
import { loadFile } from "../../../storage.ts";
import { HERKUNFT_API_OCR } from "../ocr-text.ts";
import { MAX_BYTES } from "../pdf-volltext.ts";
import { bildErkennen, dienstBereit, DienstNichtBereit, erkenntText } from "./ocr-dienst.ts";
import { sucheInSeiten } from "./suche.ts";

/*
 * Texterkennung für Scans und Fotos: Nach dem Upload und im Nachlauf des Schedulers liest der Dienst im eigenen Container
 * jede Seite einmal. Die Wörter mit ihrer Lage stehen je Seite in der Datenbank, damit man sie in der Vorschau anklicken und
 * einrahmen kann; der Text steht für die Suche in `file_texts`. Beides ist aus der Datei abgeleitet.
 */

/** Herkunft in `file_texts.source` */
export const HERKUNFT_TEXTERKENNUNG = "texterkennung";
const AKTEUR = "system:texterkennung";

const DAUER_MS = 10 * 60_000;
const VERSUCHE = 3;
const PAUSE_STUNDEN = 1;
/** Rechnungen stehen vorn; der Rest eines langen Scans hielte alles andere auf */
const SEITEN = 20;
const PDF_MS = 60_000;
/** 300 dpi, höchstens rund eine A4-Seite: Darüber wird Tesseract nur langsamer */
const PUNKTE_JE_ZOLL = 72;
const DPI = 300;
const PIXEL = 9_000_000;
const FOTO_KANTE = 3_500;
/** Weniger Zeichen sind ein Stempel oder eine Seitenzahl, kein Text (wie pdf-volltext.ts) */
const MIN_ZEICHEN = 40;
/** So lange wartet eine offene Vorschau auf den Text; danach steht er beim nächsten Öffnen da */
const WARTEN_MINUTEN = 10;
/** Antwortet der Dienst nicht, fragt ihn eine geöffnete Vorschau so lange nicht wieder */
const DIENST_PAUSE_MS = 2 * 60_000;

const d = schema.documents;
const ft = schema.fileTexts;
const FOTOS = ["image/jpeg", "image/png", "image/webp", "image/heic"];

const zeichen = (seite: PageText) => seite.lines.reduce((summe, zeile) => summe + zeile.words.reduce((n, wort) => n + wort.text.length, 0), 0);

const fotoUmwandeln = seitenSchlange(Number.POSITIVE_INFINITY, PDF_MS, (meldung) => new Error(meldung));

/** Fotos und Scans; mitgeschickter OCR-Text nennt keine Lage, und ohne Eintrag in `t` fehlen die Seiten zum eigenen: beide zählen dazu */
const lesbar = or(
  inArray(d.mimeType, FOTOS),
  and(eq(d.mimeType, "application/pdf"), or(isNull(ft.text), inArray(ft.source, [HERKUNFT_API_OCR, HERKUNFT_TEXTERKENNUNG])), sql`${ft.id} is not null`),
);

interface Datei {
  id: string;
  sha256: string;
  mimeType: string;
}

/*
 * Nitro-Plugins und SSR-Bundle laden getrennte Modulkopien; je Firma wird trotzdem nur eine Datei zur Zeit gelesen. `vorne`:
 * Belege, die gerade jemand ansieht
 */
interface Prozess {
  laeuft: Promise<TexterkennungLauf> | null;
  nochmal: boolean;
  vorne: Set<string>;
  pauseBis: number;
}
const PROZESS = Symbol.for("openbuch.texterkennung");
const prozessweit = globalThis as { [PROZESS]?: Prozess };
const prozess = prozessweit[PROZESS] ?? jeFirma<Prozess>(() => ({ laeuft: null, nochmal: false, vorne: new Set(), pauseBis: 0 }));
prozessweit[PROZESS] = prozess;

async function naechste(ausser: readonly string[]): Promise<Datei | undefined> {
  const vorne = [...prozess.vorne];
  const [datei] = await db
    .select({ id: d.id, sha256: d.sha256, mimeType: d.mimeType })
    .from(d)
    .leftJoin(ft, eq(ft.documentId, d.id))
    .leftJoin(t, eq(t.documentId, d.id))
    .where(
      and(
        lesbar,
        or(isNull(t.documentId), and(eq(t.stand, "offen"), sql`${t.begonnenAt} < now() - make_interval(hours => ${PAUSE_STUNDEN})`)),
        ausser.length > 0 ? notInArray(d.id, [...ausser]) : undefined,
      ),
    )
    .orderBy(...(vorne.length > 0 ? [desc(inArray(d.id, vorne))] : []), desc(d.uploadedAt), d.id)
    .limit(1);
  return datei;
}

/** Vor der Arbeit gezählt: Bricht etwas mittendrin ab, bleibt es ein Versuch, und zwei Läufe nehmen nie dieselbe Datei */
async function beginne(id: string): Promise<number | null> {
  const [zeile] = await db
    .insert(t)
    .values({ documentId: id })
    .onConflictDoUpdate({
      target: t.documentId,
      set: { versuche: sql`${t.versuche} + 1`, begonnenAt: sql`now()` },
      setWhere: and(eq(t.stand, "offen"), sql`${t.begonnenAt} < now() - make_interval(hours => ${PAUSE_STUNDEN})`),
    })
    .returning({ versuche: t.versuche });
  return zeile?.versuche ?? null;
}

/** Der Dienst hat den Beleg nicht gelesen: Der Versuch zählt nicht, und der nächste Lauf darf ihn gleich wieder nehmen */
async function gibZurueck(id: string): Promise<void> {
  const erster = await db
    .delete(t)
    .where(and(eq(t.documentId, id), eq(t.versuche, 1)))
    .returning({ id: t.documentId });
  if (erster.length > 0) return;
  await db
    .update(t)
    .set({ versuche: sql`${t.versuche} - 1`, begonnenAt: sql`now() - make_interval(hours => ${PAUSE_STUNDEN + 1})` })
    .where(eq(t.documentId, id));
}

/** Breite eines Seitenbilds in Pixeln für eine Seite in Punkt */
export function bildbreiteFuer({ width, height }: { width: number; height: number }): number {
  return Math.max(1, Math.round(Math.min((width / PUNKTE_JE_ZOLL) * DPI, Math.sqrt((PIXEL * width) / height))));
}

/** Die Lage der Wörter in Punkt der Seite statt in Pixeln des Bilds, wie beim Text aus dem PDF selbst */
function inPunkt(seite: PageText, { width, height }: { width: number; height: number }): PageText {
  const [quer, hoch] = [width / seite.width, height / seite.height];
  const zehntel = (wert: number) => Math.round(wert * 10) / 10;
  const lines = seite.lines.map((zeile) => ({
    ...zeile,
    words: zeile.words.map((w) => ({ ...w, x: zehntel(w.x * quer), y: zehntel(w.y * hoch), width: zehntel(w.width * quer), height: zehntel(w.height * hoch) })),
  }));
  return { ...seite, width, height, lines };
}

/** Die Seiten eines PDF; was schon Text hat, bleibt beim PDF */
async function pdfSeiten(pdf: Uint8Array): Promise<Map<number, PageText>> {
  const seiten = new Map<number, PageText>();
  const { sizes } = await mitPdf(pdf, PDF_MS, (leser, quelle, signal) => leser.info(quelle, { signal }));
  for (const [i, groesse] of sizes.slice(0, SEITEN).entries()) {
    const nr = i + 1;
    // Je Seite neu angestellt: Die Vorschau anderer wartet nicht, bis ein langer Scan erkannt ist
    const vorhanden = await mitPdf(pdf, PDF_MS, (leser, quelle, signal) => leser.pageText(quelle, nr, { signal }));
    if (zeichen(vorhanden) >= MIN_ZEICHEN) continue;
    const bild = await mitPdf(pdf, PDF_MS, (leser, quelle) => leser.pageImage(quelle, nr, bildbreiteFuer(groesse)));
    seiten.set(nr, inPunkt(await bildErkennen(bild.bytes), groesse));
  }
  return seiten;
}

async function erkenne({ sha256, mimeType }: Datei): Promise<Map<number, PageText>> {
  const datei = await loadFile(sha256);
  if (mimeType === "application/pdf") return pdfSeiten(datei);
  // Gedreht wie in der Vorschau: Die Umwandlung wendet die Drehung aus den Bilddaten an
  const foto = await fotoUmwandeln({ aktion: "bild", bytes: datei.toString("base64"), kante: FOTO_KANTE });
  return new Map([[1, await bildErkennen(foto)]]);
}

const textVon = (seiten: Iterable<PageText>) =>
  [...seiten]
    .flatMap((seite) => seite.lines.map((zeile) => zeile.words.map((wort) => wort.text).join(" ")))
    .join("\n")
    .slice(0, MAX_BYTES / 4);

/** False, wenn der Beleg inzwischen gelöscht ist oder eine andere Datei hat (seiten.ts): Dann beginnt er von vorn */
async function speichere({ id, sha256 }: Datei, seiten: Map<number, PageText>): Promise<boolean> {
  const text = textVon(seiten.values());
  return withActor(AKTEUR, async (tx) => {
    const [beleg] = await tx.select({ sha256: d.sha256 }).from(d).where(eq(d.id, id)).for("share");
    if (beleg?.sha256 !== sha256) {
      await tx.delete(t).where(eq(t.documentId, id));
      return false;
    }
    const [offen] = await tx.update(t).set({ stand: "fertig" }).where(eq(t.documentId, id)).returning({ id: t.documentId });
    if (!offen) return false;
    await tx.delete(erkannteSeiten).where(eq(erkannteSeiten.documentId, id));
    if (seiten.size > 0) await tx.insert(erkannteSeiten).values([...seiten].map(([seite, inhalt]) => ({ documentId: id, seite, inhalt })));
    if (!text) return true;
    // Text aus dem PDF und mitgeschickter OCR-Text gehen vor
    await tx
      .insert(ft)
      .values({ documentId: id, source: HERKUNFT_TEXTERKENNUNG, text })
      .onConflictDoUpdate({
        target: ft.documentId,
        set: { source: HERKUNFT_TEXTERKENNUNG, text, updatedAt: new Date() },
        setWhere: isNull(ft.text),
      });
    return true;
  });
}

export interface TexterkennungLauf {
  gelesen: number;
  aufgegeben: number;
  /** Der Dienst antwortet nicht oder ist ausgelastet; der nächste Lauf versucht es wieder */
  dienstFehlt: boolean;
}

async function lauf(dauerMs: number): Promise<TexterkennungLauf> {
  const stand: TexterkennungLauf = { gelesen: 0, aufgegeben: 0, dienstFehlt: false };
  const ende = Date.now() + dauerMs;
  const gesehen: string[] = [];
  const ohneDienst = (): TexterkennungLauf => {
    prozess.pauseBis = Date.now() + DIENST_PAUSE_MS;
    return { ...stand, dienstFehlt: true };
  };
  while (Date.now() < ende) {
    const datei = await naechste(gesehen);
    if (!datei) return stand;
    if (!(await dienstBereit())) return ohneDienst();
    prozess.pauseBis = 0;
    prozess.vorne.delete(datei.id);
    gesehen.push(datei.id);
    const versuch = await beginne(datei.id);
    if (versuch === null) continue;
    try {
      if (versuch > VERSUCHE) throw new Error("Texterkennung: brach jedes Mal ab");
      if (await speichere(datei, await erkenne(datei))) stand.gelesen++;
      // Mit einer neuen Datei ist er wieder offen
      else gesehen.pop();
    } catch (error) {
      if (error instanceof DienstNichtBereit) {
        await gibZurueck(datei.id);
        return ohneDienst();
      }
      // Nur Art und Beleg: Datenbankfehler können den erkannten Text enthalten
      console.warn("Texterkennung: Beleg nicht gelesen", { id: datei.id, versuch, grund: error instanceof Error ? error.name : "unbekannt" });
      if (versuch < VERSUCHE) continue;
      await db.update(t).set({ stand: "aufgegeben" }).where(eq(t.documentId, datei.id));
      stand.aufgegeben++;
    }
  }
  return stand;
}

/** Liest, was noch offen ist, die neuesten zuerst; läuft schon einer, sieht er danach noch einmal nach */
export function runDueTexterkennung(dauerMs = DAUER_MS): Promise<TexterkennungLauf> {
  if (!erkenntText()) return Promise.resolve({ gelesen: 0, aufgegeben: 0, dienstFehlt: false });
  if (prozess.laeuft) {
    prozess.nochmal = true;
    return prozess.laeuft;
  }
  prozess.nochmal = false;
  prozess.laeuft = lauf(dauerMs).finally(() => {
    prozess.laeuft = null;
    if (prozess.nochmal) texterkennungAnstossen();
  });
  return prozess.laeuft;
}

const meldeFehler = () => console.error("Texterkennung konnte nicht laufen");

/** Nach einem Upload im Hintergrund; was dabei ausfällt, holt der Nachlauf nach */
export function texterkennungAnstossen(): void {
  void runDueTexterkennung().catch(meldeFehler);
}

/** Der erkannte Text eines Scans oder Fotos, Zeile für Zeile; leer ohne */
export async function erkannterText(documentId: string): Promise<string> {
  const [zeile] = await db
    .select({ text: ft.text })
    .from(ft)
    .where(and(eq(ft.documentId, documentId), eq(ft.source, HERKUNFT_TEXTERKENNUNG)));
  return zeile?.text ?? "";
}

/** Wo ein Text im erkannten Scan steht, für die Suche in der Vorschau; null, wenn nichts erkannt ist */
export async function erkannteSuche(documentId: string, text: string): Promise<SearchResult | null> {
  const seiten = await db
    .select({ seite: erkannteSeiten.seite, inhalt: erkannteSeiten.inhalt })
    .from(erkannteSeiten)
    .where(eq(erkannteSeiten.documentId, documentId));
  return seiten.length > 0
    ? sucheInSeiten(
        seiten.toSorted((a, b) => a.seite - b.seite),
        text,
      )
    : null;
}

/** Die erkannten Wörter einer Seite; „laeuft“, solange die Vorschau darauf warten kann. Einen noch offenen Beleg liest er gleich */
async function erkannteSeite(documentId: string, seite: number): Promise<PageText | "laeuft" | null> {
  const [zeile] = await db
    .select({ inhalt: erkannteSeiten.inhalt })
    .from(erkannteSeiten)
    .where(and(eq(erkannteSeiten.documentId, documentId), eq(erkannteSeiten.seite, seite)));
  if (zeile) return zeile.inhalt;
  if (!erkenntText() || isReadOnly()) return null;
  const [offen] = await db
    .select({ begonnen: t.documentId })
    .from(d)
    .leftJoin(ft, eq(ft.documentId, d.id))
    .leftJoin(t, eq(t.documentId, d.id))
    .where(
      and(
        eq(d.id, documentId),
        lesbar,
        or(isNull(t.documentId), and(eq(t.stand, "offen"), sql`${t.begonnenAt} > now() - make_interval(mins => ${WARTEN_MINUTEN})`)),
      ),
    );
  if (!offen) return null;
  if (offen.begonnen === null) {
    if (Date.now() < prozess.pauseBis) return null;
    prozess.vorne.add(documentId);
    texterkennungAnstossen();
  }
  return "laeuft";
}

/** Der Text der Vorschau: erkannt, sonst der aus dem PDF. Wird der Beleg gerade gelesen, fragt sie wie bei Auslastung wieder */
export async function mitErkanntemText(documentId: string, seite: number, ausPdf: PageText | "ausgelastet" | null): Promise<PageText | "ausgelastet" | null> {
  const erkannt = await erkannteSeite(documentId, seite);
  if (erkannt === null || erkannt === "laeuft") return erkannt && ausPdf !== "ausgelastet" && !ausPdf?.lines.length ? "ausgelastet" : ausPdf;
  return erkannt;
}
