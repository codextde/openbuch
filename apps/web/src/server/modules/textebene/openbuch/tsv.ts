import type { Line, PageText, Word } from "@speicherstadt/pdf";

/* Die Tabelle von Tesseract (`tsv`) als Seite mit Zeilen und Wörtern, wie der PDF-Leser sie liefert. */

/** Spalten: level, page_num, block_num, par_num, line_num, word_num, left, top, width, height, conf, text */
const SEITE = 1;
const WORT = 5;
/** Unsicher gelesen sind einzelne Zeichen meist Flecken und Linien; ganze Wörter stimmen oft trotzdem */
const SICHERHEIT_AB = 30;
const WORTARTIG = /[\p{L}\p{N}]{2}/u;
/** Wie beim Leser der PDFs (pdf-leser.ts) */
const WOERTER_HOECHSTENS = 5000;
const ZEICHEN_HOECHSTENS = 200;

/** Steuerzeichen nimmt PostgreSQL zum Teil nicht an, und zu sehen sind sie nie */
const lesbar = (text: string) =>
  text
    .replace(/\p{Cc}/gu, "")
    .trim()
    .slice(0, ZEICHEN_HOECHSTENS);

const mittel = (werte: readonly number[]) => werte.reduce((summe, wert) => summe + wert, 0) / werte.length;

const mitte = (w: Word) => ({ x: w.x + w.width / 2, y: w.y + w.height / 2 });

/** Wohin die Zeilen der Seite laufen: Liegt sie auf der Seite oder auf dem Kopf, nennt Tesseract trotzdem die Lage im Bild */
function richtung(zeilen: readonly Line[]): Line["rotation"] {
  const wege = zeilen.map(({ words }) => ({ von: mitte(words[0]!), bis: mitte(words.at(-1)!) }));
  const x = wege.reduce((summe, { von, bis }) => summe + bis.x - von.x, 0);
  const y = wege.reduce((summe, { von, bis }) => summe + bis.y - von.y, 0);
  if (Math.abs(y) > Math.abs(x)) return y > 0 ? 90 : 270;
  return x < 0 ? 180 : 0;
}

const gekippt = (w: Word): Word => ({ text: w.text, x: w.y, y: w.x, width: w.height, height: w.width });

/**
 * Tesseract misst jedes Wort eng um seine Zeichen: „—“ ist zwei Punkt hoch, „Hafenweg“ reicht tiefer als „3“. Alle Wörter
 * einer Zeile bekommen die Höhe des höchsten und liegen mittig auf einer Geraden, die einem schiefen Scan folgt. So
 * bleiben sie beim Einrahmen und mit den Pfeiltasten in einer Zeile, und auch ein Strich lässt sich treffen.
 */
function aufEinerLinie(words: readonly Word[]): Word[] {
  const height = Math.max(...words.map((w) => w.height));
  const orte = words.map(mitte);
  const [x0, y0] = [mittel(orte.map((o) => o.x)), mittel(orte.map((o) => o.y))];
  const breite = orte.reduce((summe, o) => summe + (o.x - x0) ** 2, 0);
  const steigung = breite === 0 ? 0 : orte.reduce((summe, o) => summe + (o.x - x0) * (o.y - y0), 0) / breite;
  return words.map((w, i) => ({ ...w, y: Math.max(0, Math.round(y0 + steigung * (orte[i]!.x - x0) - height / 2)), height }));
}

export function seiteAusTsv(tabelle: string): PageText {
  const seite: PageText = { width: 1, height: 1, lines: [], truncated: false };
  const zeilen = new Map<string, Line>();
  const stand = { woerter: 0 };
  for (const zeile of tabelle.split("\n").slice(1)) {
    const spalten = zeile.split("\t");
    const [ebene, , block, absatz, nummer, , x, y, width, height, sicherheit] = spalten.map(Number) as number[];
    if (ebene === SEITE && width && height) Object.assign(seite, { width, height });
    if (ebene !== WORT || !width || !height || x === undefined || y === undefined) continue;
    const text = lesbar(spalten.slice(11).join(" "));
    if (!text || (sicherheit! < SICHERHEIT_AB && !WORTARTIG.test(text))) continue;
    if (stand.woerter >= WOERTER_HOECHSTENS) {
      seite.truncated = true;
      break;
    }
    stand.woerter++;
    const schluessel = `${block}:${absatz}:${nummer}`;
    const vorhanden = zeilen.get(schluessel);
    const line: Line = vorhanden ?? { rotation: 0, words: [] };
    if (!vorhanden) {
      zeilen.set(schluessel, line);
      seite.lines.push(line);
    }
    line.words.push({ text, x, y, width, height });
  }
  const rotation = richtung(seite.lines);
  const ausrichten = (words: Word[]) => (rotation % 180 === 0 ? aufEinerLinie(words) : aufEinerLinie(words.map(gekippt)).map(gekippt));
  return { ...seite, lines: seite.lines.map(({ words }) => ({ rotation, words: ausrichten(words) })) };
}
