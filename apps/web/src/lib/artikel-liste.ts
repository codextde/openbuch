import { ARTICLE_KINDS, type ArticleKind, exactOf, type ExactPrice } from "@haben/core";
import { z } from "zod/mini";
import { textInAdresse } from "./text-in-adresse.ts";

/*
 * Filter und Reihenfolge der Artikelliste in der Adresse, für die Seite und den Export (/api/artikel/csv) gleich: In der Datei stehen
 * dieselben Artikel in derselben Reihenfolge wie auf der Seite.
 */

export const ARTIKEL_SORTIERUNG = ["nummer", "bezeichnung", "preis", "geaendert"] as const;
export type ArtikelSortierung = (typeof ARTIKEL_SORTIERUNG)[number];
export type Richtung = "auf" | "ab";

/** Spalten neben der Bezeichnung, die man ein- und ausblendet */
export const ARTIKEL_SPALTEN = [
  ["art", "Art"],
  ["gtin", "GTIN"],
  ["einkauf", "Einkaufspreis"],
  ["marge", "Marge"],
  ["preis", "Preis"],
  ["steuer", "USt"],
  ["geaendert", "Geändert"],
] as const;
export type ArtikelSpalte = (typeof ARTIKEL_SPALTEN)[number][0];
export const SPALTEN_AB_WERK: readonly ArtikelSpalte[] = ["preis", "steuer"];

export const ARTIKELART_LABEL: Record<ArticleKind, string> = { produkt: "Produkt", dienstleistung: "Dienstleistung" };

export const artikelSuche = z.object({
  archiv: z.optional(z.boolean()),
  art: z.optional(z.enum(ARTICLE_KINDS)),
  suche: z.optional(textInAdresse(z.string())),
  sort: z.optional(z.enum(ARTIKEL_SORTIERUNG)),
  dir: z.optional(z.enum(["auf", "ab"])),
});
export type ArtikelSuche = z.infer<typeof artikelSuche>;

interface Zeile {
  number: string;
  gtin: string;
  description: string;
  detail: string;
  note: string;
  kind: ArticleKind;
  unitPrice: number;
  unitPriceExact: ExactPrice | null;
  archivedAt: Date | null;
  updatedAt: Date;
}

const nachText = new Intl.Collator("de", { numeric: true, sensitivity: "base" }).compare;

const vergleiche: Record<ArtikelSortierung, (a: Zeile, b: Zeile) => number> = {
  // Artikel ohne Nummer stehen hinten
  nummer: (a, b) => Number(!a.number) - Number(!b.number) || nachText(a.number, b.number),
  bezeichnung: (a, b) => nachText(a.description, b.description),
  preis: (a, b) => exactOf(a) - exactOf(b),
  geaendert: (a, b) => a.updatedAt.getTime() - b.updatedAt.getTime(),
};

/** Preis und Datum beginnen mit dem größten, Texte vorn im Alphabet */
export const ersteRichtung = (sort: ArtikelSortierung): Richtung => (sort === "preis" || sort === "geaendert" ? "ab" : "auf");

export function gezeigteArtikel<T extends Zeile>(artikel: readonly T[], { archiv = false, art, suche = "", sort = "nummer", dir }: ArtikelSuche): T[] {
  const nadel = suche.trim().toLowerCase();
  const vorzeichen = (dir ?? ersteRichtung(sort)) === "auf" ? 1 : -1;
  return artikel
    .filter(
      (a) =>
        Boolean(a.archivedAt) === archiv &&
        (!art || a.kind === art) &&
        (!nadel || [a.description, a.number, a.gtin, a.detail, a.note].some((text) => text.toLowerCase().includes(nadel))),
    )
    .sort((a, b) => vorzeichen * vergleiche[sort](a, b) || nachText(a.description, b.description));
}

/** Nettopreis minus Einkaufspreis in Prozent des Nettopreises (Handelsspanne); null ohne Einkaufspreis oder ohne Preis */
export function marge(netto: ExactPrice, einkauf: ExactPrice | null): number | null {
  return einkauf === null || netto <= 0 ? null : (netto - einkauf) / netto;
}
