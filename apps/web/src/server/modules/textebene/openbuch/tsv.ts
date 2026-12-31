import type { Line, PageText } from "@speicherstadt/pdf";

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

/**
 * Tesseract misst jedes Wort eng um seine Zeichen: „—“ ist zwei Punkt hoch, „Hafenweg“ reicht tiefer als „3“. Alle Wörter
 * einer Zeile bekommen die Höhe des höchsten und liegen mittig auf einer Geraden, die einem schiefen Scan folgt. So
 * bleiben sie beim Einrahmen und mit den Pfeiltasten in einer Zeile, und auch ein Strich lässt sich treffen.
 */
function aufEinerLinie({ rotation, words }: Line): Line {
  const height = Math.max(...words.map((w) => w.height));
  const orte = words.map((w) => ({ x: w.x + w.width / 2, y: w.y + w.height / 2 }));
  const [x0, y0] = [mittel(orte.map((o) => o.x)), mittel(orte.map((o) => o.y))];
  const breite = orte.reduce((summe, o) => summe + (o.x - x0) ** 2, 0);
  const steigung = breite === 0 ? 0 : orte.reduce((summe, o) => summe + (o.x - x0) * (o.y - y0), 0) / breite;
  return { rotation, words: words.map((w, i) => ({ ...w, y: Math.max(0, Math.round(y0 + steigung * (orte[i]!.x - x0) - height / 2)), height })) };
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
  return { ...seite, lines: seite.lines.map(aufEinerLinie) };
}
