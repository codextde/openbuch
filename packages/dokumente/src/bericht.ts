import { type Bericht, type BerichtTabelle, type BerichtZelle, formatDecimal } from "@haben/core";
import { formatDate } from "./format.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";
import { getCompiler } from "./typst-compiler.ts";

/*
 * Eine Auswertung (@haben/core, bericht.ts) als PDF/A-3b: Kopf, Tabellen, Hinweise. Hier wird nur formatiert,
 * templates/bericht.typ setzt.
 */

const zelle = (z: BerichtZelle) => (z === null ? "" : typeof z === "number" ? formatDecimal(z) : printableText(z));

const tabelle = ({ titel, spalten, zeilen, leer }: BerichtTabelle) => ({
  titel: titel ? printableText(titel) : null,
  spalten: spalten.map((s) => ({ titel: s.titel, rechts: s.rechts ?? false, breite: s.breite ? Number.parseFloat(s.breite) : null })),
  zeilen: zeilen.map((z) => ({ art: z.art ?? "zeile", zellen: z.zellen.map(zelle) })),
  leer: zeilen.length === 0 ? (leer ?? "Keine Einträge.") : null,
});

/** Druckfertige Texte für templates/bericht.typ */
export function berichtPdfData(b: Bericht, heute: string) {
  const firma = printableText(b.firma);
  return {
    docTitle: firma ? `${b.titel} ${firma}` : b.titel,
    author: firma,
    title: b.titel,
    quer: b.quer,
    kopf: [...(firma ? [{ label: "Firma", wert: firma }] : []), ...b.kopf.map(([label, wert]) => ({ label, wert: printableText(wert) }))],
    tabellen: b.tabellen.map(tabelle),
    hinweise: b.hinweise.map(printableText),
    unterschriften: b.unterschriften ?? [],
    erstellt: `Erstellt am ${formatDate(heute)}`,
  };
}

export function buildBerichtPdf(b: Bericht, heute: string): Uint8Array {
  const pdf = renderBlattPdf("bericht.typ", berichtPdfData(b, heute), heute, b.titel, {});
  // Typst behielte sonst die letzten zehn PDFs, bei langen Listen viel Speicher
  getCompiler().evictCache(0);
  return pdf;
}
