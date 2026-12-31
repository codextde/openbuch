import type { PageText, Word } from "@speicherstadt/pdf/text-layer";
import { wortzeilen } from "../../lib/belegwoerter.ts";

/** Ein Rechteck auf der Seite in Anteilen ihrer Breite und Höhe, 0 bis 1 */
export interface Ausschnitt {
  links: number;
  oben: number;
  rechts: number;
  unten: number;
}

export const ausschnitt = (a: { x: number; y: number }, b: { x: number; y: number }): Ausschnitt => ({
  links: Math.min(a.x, b.x),
  oben: Math.min(a.y, b.y),
  rechts: Math.max(a.x, b.x),
  unten: Math.max(a.y, b.y),
});

const zwischen = (wert: number, von: number, bis: number) => wert >= von && wert <= bis;

/**
 * Die Wörter, deren Mitte im Rahmen liegt, als ein Wort: in Leserichtung, die Zeilen getrennt durch Umbrüche, mit der Lage
 * über alle zusammen. Ein Tippen (Rahmen ohne Fläche) meint das Wort darunter. Null, wenn da nichts steht
 */
export function wortImRahmen(blatt: PageText, { links, oben, rechts, unten }: Ausschnitt): Word | null {
  const [von, bis] = [
    { x: links * blatt.width, y: oben * blatt.height },
    { x: rechts * blatt.width, y: unten * blatt.height },
  ];
  const getippt = links === rechts && oben === unten;
  const trifft = (w: Word) =>
    getippt
      ? zwischen(von.x, w.x, w.x + w.width) && zwischen(von.y, w.y, w.y + w.height)
      : zwischen(w.x + w.width / 2, von.x, bis.x) && zwischen(w.y + w.height / 2, von.y, bis.y);
  const zeilen = wortzeilen(blatt)
    .map((zeile) => zeile.filter(trifft))
    .filter((zeile) => zeile.length > 0);
  const woerter = zeilen.flat();
  if (woerter.length === 0) return null;
  const x = Math.min(...woerter.map((w) => w.x));
  const y = Math.min(...woerter.map((w) => w.y));
  return {
    text: zeilen.map((zeile) => zeile.map((w) => w.text.trim()).join(" ")).join("\n"),
    x,
    y,
    width: Math.max(...woerter.map((w) => w.x + w.width)) - x,
    height: Math.max(...woerter.map((w) => w.y + w.height)) - y,
  };
}
