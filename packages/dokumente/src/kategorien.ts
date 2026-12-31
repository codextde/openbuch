import type { KategorieListe } from "@haben/core";
import { formatDate } from "./format.ts";
import { renderBlattPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";

/* Liste der Ausgabenkategorien mit Konto und Erklärung als PDF/A-3b, quer auf A4; templates/kategorien.typ setzt. */

/** Druckfertige Texte für templates/kategorien.typ */
export function kategorienPdfData({ firma, kontenrahmen, stand, zeilen }: KategorieListe) {
  const name = printableText(firma);
  const anderer = kontenrahmen === "SKR03" ? "SKR04" : "SKR03";
  const gruppen = [...new Set(zeilen.map((z) => z.gruppe))];
  return {
    docTitle: name ? `Kategorien und Konten ${name}` : "Kategorien und Konten",
    author: name,
    title: "Kategorien und Konten",
    untertitel: name,
    spalten: ["Kategorie", kontenrahmen, anderer, "Gehört dazu", "Umsatzsteuer", "Anlage EÜR"],
    gruppen: gruppen.map((titel) => ({
      titel,
      zeilen: zeilen
        .filter((z) => z.gruppe === titel)
        .map((z) => ({
          label: z.label,
          konto: z[kontenrahmen],
          andererKonto: z[anderer],
          was: `${z.was} Etwa: ${z.beispiele}.`,
          nicht: z.nicht,
          ust: z.ust,
          euer: z.euer || "keine Betriebsausgabe",
        })),
    })),
    hinweis: "Die Umsatzsteuer steht auf der Rechnung; hier steht nur, was üblich ist. Gleiche die Konten mit deiner Steuerberatung ab.",
    erstellt: `Erstellt am ${formatDate(stand)}`,
  };
}

export function buildKategorienPdf(liste: KategorieListe): Promise<Uint8Array> {
  return renderBlattPdf("kategorien.typ", kategorienPdfData(liste), liste.stand, "Kategorien und Konten", {});
}
