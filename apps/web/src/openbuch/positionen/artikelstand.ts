// Artikel hinter einer Position: ihn wiederfinden, Abweichungen und Änderungen seit dem Einfügen nennen
import {
  convertUnitPrice,
  type Artikelstand,
  exactOf,
  formatUnitPrice,
  parseUnitPrice,
  type PriceMode,
  storedUnitPrice,
  type UnitPrice,
  unitPriceFields,
  unitPriceText,
} from "@haben/core";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { articleTexts, type LineState, sameText } from "../../lib/editor-lines.ts";
import { mitWertenAus, ohnePflichtwerte } from "../../lib/pflichtfelder.ts";

type Sprache = "de" | "en";
type Artikel = Pick<
  ArticleOption,
  "id" | "number" | "description" | "detail" | "descriptionEn" | "detailEn" | "unitPrice" | "unitPriceExact" | "taxRate" | "priceIncludesTax" | "requiredFields"
>;

/** Preis und Texte des Artikels, wie sie eine Position in dieser Sprache bekommt; die Position merkt sie sich */
export const artikelstandVon = (article: Artikel, language: Sprache): Artikelstand => ({
  price: exactOf(article),
  priceIncludesTax: article.priceIncludesTax,
  ...articleTexts(article, language),
});

/** Artikel der Position: der, aus dem sie kommt, sonst der einzige mit ihrer Nummer */
export function artikelDer<A extends Pick<Artikel, "id" | "number">>(
  line: { articleId?: string | null | undefined; itemNumber?: string | undefined },
  articles: readonly A[],
): A | undefined {
  const eigener = articles.find((article) => article.id === line.articleId);
  if (eigener || !line.itemNumber) return eigener;
  const gleiche = articles.filter((article) => article.number === line.itemNumber);
  return gleiche.length === 1 ? gleiche[0] : undefined;
}

/** Preis des Artikels in der Preisart des Belegs; ohne ausgewiesene Umsatzsteuer (mode null) wie am Artikel */
function preisImBeleg(preis: UnitPrice, article: Pick<Artikel, "taxRate">, brutto: boolean, mode: PriceMode | null): UnitPrice {
  const from = brutto ? "brutto" : "netto";
  return convertUnitPrice(storedUnitPrice(preis), article.taxRate, from, mode ?? from);
}

export interface Angleichung {
  article: Artikel;
  preis: { alt: UnitPrice; neu: UnitPrice } | null;
  bezeichnung: { alt: string; neu: string } | null;
  text: { alt: string; neu: string } | null;
}

/** Position, wie sie im Beleg steht; `unitPrice` gelesen, null, solange dort kein Preis steht */
export interface PositionZumArtikel {
  description: string;
  detail: string;
  preis: UnitPrice | null;
  articleId?: string | null | undefined;
  articleState?: Artikelstand | null | undefined;
}

/** Worin sich Position und Artikel unterscheiden: `alt` steht im Beleg, `neu` am Artikel; null, wenn alles gleich ist */
export function abweichung(line: PositionZumArtikel, article: Artikel, language: Sprache, mode: PriceMode | null): Angleichung | null {
  const texte = articleTexts(article, language);
  const neu = preisImBeleg(article, article, article.priceIncludesTax, mode);
  const eigen = (text: string) => ohnePflichtwerte(text, article.requiredFields);
  const ergebnis: Angleichung = {
    article,
    preis: line.preis && exactOf(line.preis) !== exactOf(neu) ? { alt: line.preis, neu } : null,
    bezeichnung: sameText(line.description, texte.description) ? null : { alt: line.description, neu: texte.description },
    text: sameText(eigen(line.detail), eigen(texte.detail)) ? null : { alt: eigen(line.detail), neu: eigen(texte.detail) },
  };
  return ergebnis.preis || ergebnis.bezeichnung || ergebnis.text ? ergebnis : null;
}

export interface Artikelaenderung extends Angleichung {
  /** Die Position weicht schon länger vom Artikel ab: Preis oder Text sind im Beleg von Hand geändert */
  vonHand: boolean;
}

/**
 * Was sich am Artikel geändert hat, seit die Position ihn übernommen hat, und im Beleg noch anders steht. Ohne gemerkten
 * Stand ist nicht zu sagen, ob der Artikel oder die Position abweicht; dann gibt es keinen Hinweis
 */
export function artikelaenderung(line: PositionZumArtikel, articles: readonly Artikel[], language: Sprache, mode: PriceMode | null): Artikelaenderung | null {
  const stand = line.articleState;
  const article = articles.find((a) => a.id === line.articleId);
  if (!stand || !article) return null;
  const jetzt = artikelstandVon(article, language);
  const diff = abweichung(line, article, language, mode);
  if (!diff) return null;
  const preisNeu = stand.price !== jetzt.price || stand.priceIncludesTax !== jetzt.priceIncludesTax;
  const ergebnis = {
    article,
    preis: preisNeu ? diff.preis : null,
    bezeichnung: sameText(stand.description, jetzt.description) ? null : diff.bezeichnung,
    text: sameText(stand.detail, jetzt.detail) ? null : diff.text,
  };
  if (!ergebnis.preis && !ergebnis.bezeichnung && !ergebnis.text) return null;
  const damals = preisImBeleg(unitPriceFields(stand.price), article, stand.priceIncludesTax, mode);
  const vonHand =
    (ergebnis.preis !== null && exactOf(ergebnis.preis.alt) !== exactOf(damals)) ||
    (ergebnis.bezeichnung !== null && !sameText(ergebnis.bezeichnung.alt, stand.description)) ||
    (ergebnis.text !== null && !sameText(ergebnis.text.alt, ohnePflichtwerte(stand.detail, article.requiredFields)));
  return { ...ergebnis, vonHand };
}

/** Position im Editor, mit gelesenem Preis */
export const zumArtikel = (line: LineState): PositionZumArtikel => ({ ...line, preis: parseUnitPrice(line.unitPrice) });

/** Die genannten Unterschiede in die Position übernehmen; ihre Werte zu den Pflichtfeldern des Artikels bleiben */
export const angeglichen = (line: LineState, { article, preis, bezeichnung, text }: Angleichung): LineState => ({
  ...line,
  ...(preis ? { unitPrice: unitPriceText(preis.neu) } : {}),
  ...(bezeichnung ? { description: bezeichnung.neu } : {}),
  ...(text ? { detail: mitWertenAus(line.detail, text.neu, article.requiredFields) } : {}),
});

/** Den heutigen Stand des Artikels merken: Die Position bleibt, wie sie ist, und der Hinweis kommt erst mit der nächsten Änderung wieder */
export const standGemerkt = (line: LineState, article: Artikel, language: Sprache): LineState => ({
  ...line,
  articleId: article.id,
  articleState: artikelstandVon(article, language),
});

/** Neue Sprache des Belegs: Der gemerkte Stand gilt für die Texte in ihr, sonst sähe die Übersetzung wie eine Änderung aus */
export const standInSprache = (
  lines: LineState[],
  articles: readonly (Parameters<typeof articleTexts>[0] & { id?: string })[],
  language: Sprache,
): LineState[] =>
  lines.map((line) => {
    const article = line.articleId ? articles.find(({ id }) => id === line.articleId) : undefined;
    return article && line.articleState ? { ...line, articleState: { ...line.articleState, ...articleTexts(article, language) } } : line;
  });

/** Preisfelder für den Artikel aus dem Preis im Beleg, in der Preisart des Artikels */
export const preisFuerArtikel = (preis: UnitPrice, article: Pick<Artikel, "taxRate" | "priceIncludesTax">, mode: PriceMode | null) => {
  const ziel = article.priceIncludesTax ? "brutto" : "netto";
  return convertUnitPrice(storedUnitPrice(preis), article.taxRate, mode ?? ziel, ziel);
};

export const preisText = (preis: UnitPrice, currency = "EUR") => formatUnitPrice(preis, currency);
