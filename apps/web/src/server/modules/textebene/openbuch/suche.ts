import type { Box, PageText, SearchResult, Word } from "@speicherstadt/pdf";

/* Suche in den erkannten Wörtern eines Scans, mit demselben Ergebnis wie die Suche des PDF-Lesers. */

const TREFFER_HOECHSTENS = 1000;

const einheitlich = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Der Teil des Worts vom ersten bis zum letzten getroffenen Zeichen; die Breite je Zeichen ist gemittelt */
function kasten({ text, x, y, width, height }: Word, von: number, bis: number): Box {
  const zeichen = width / Math.max(1, text.length);
  return { x: x + von * zeichen, y, width: (bis - von) * zeichen, height };
}

/** Treffer in einer Zeile, auch über mehrere Wörter */
function inZeile(woerter: readonly Word[], gesucht: string): Box[][] {
  const text = woerter.map((wort) => wort.text.toLowerCase()).join(" ");
  const anfaenge = woerter.map((_, i) => woerter.slice(0, i).reduce((summe, wort) => summe + wort.text.length + 1, 0));
  return [...text.matchAll(new RegExp(gesucht.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))].map(({ index }) =>
    woerter.flatMap((wort, i) => {
      const von = Math.max(0, index - anfaenge[i]!);
      const bis = Math.min(wort.text.length, index + gesucht.length - anfaenge[i]!);
      return bis > von ? [kasten(wort, von, bis)] : [];
    }),
  );
}

export function sucheInSeiten(seiten: readonly { seite: number; inhalt: PageText }[], text: string): SearchResult {
  const gesucht = einheitlich(text);
  if (!/[\p{L}\p{N}]/u.test(gesucht)) return { hits: [], truncated: false };
  const hits = seiten.flatMap(({ seite, inhalt }) => inhalt.lines.flatMap((zeile) => inZeile(zeile.words, gesucht).map((boxes) => ({ page: seite, boxes }))));
  return { hits: hits.slice(0, TREFFER_HOECHSTENS), truncated: hits.length > TREFFER_HOECHSTENS };
}
