import {
  discountedLineAmount,
  discountLabel,
  parseDiscount,
  type PriceMode,
  exactOf,
  parseUnitPrice,
  unitPriceFields,
  lineDiscountAmount,
  type Discount,
  type UnitPrice,
  type Cents,
  type ExactPrice,
  exactField,
} from "@haben/core";
import type { ArticleOption } from "../components/ArticleCombobox.tsx";
import { lineWithArticle } from "./artikel-position.ts";
import { articleTexts, type LineState, sameText } from "./editor-lines.ts";

// Artikel in der Vorlage einer wiederkehrenden Rechnung (#3826): wie in Rechnung und Auftragsbestätigung, nur ohne Positionsrabatt

/** Auch ohne den Betrag je Einheit: Sonst käme der Rabatt mit der nächsten Menge zurück (`updateEditorLine`) */
export const ohneRabatt = (line: LineState): LineState => ({ ...line, discount: "", discountPerUnit: undefined });

/** Ein Preis in Cent bleibt einer, ein feiner behält vier Nachkommastellen */
function nachRabatt(price: UnitPrice, discount: Discount): UnitPrice {
  if (!price.unitPriceExact) return { unitPrice: discountedLineAmount({ quantity: 1000, unitPrice: price.unitPrice, discount }) };
  return unitPriceFields(
    price.unitPriceExact - (discount.kind === "betrag" ? discount.value * 100 : lineDiscountAmount(Number(price.unitPriceExact), discount)),
  );
}

export type RabattHinweis = {
  /** „10 %“ oder „5,00 € je Einheit“, in der Preisart der Vorlage */
  rabatt: string;
  /** Einzelpreis nach Rabatt */
  einzelpreis: Cents;
  /** Derselbe Preis genau, nur bei mehr als zwei Nachkommastellen */
  unitPriceExact?: ExactPrice;
};

/**
 * Rabatt je Kunde (#2921), den die Vorlage nicht abzieht, solange die Position noch Nummer, Bezeichnung und vollen Preis des
 * Artikels trägt, auf Deutsch oder Englisch: Sie behält ihren Text, wenn der Kunde später auf eine andere Sprache umgestellt
 * wird. null = nichts zu sagen. Aus der Position abgeleitet, damit der Hinweis auch nach dem Speichern, nach
 * einem Kundenwechsel und bei einem Rabatt stimmt, der erst später dazukommt.
 */
export function rabattNichtUebernommen(
  line: LineState,
  { articles, contactId, mode }: { articles: readonly ArticleOption[]; contactId: string; mode: PriceMode | null },
): RabattHinweis | null {
  const price = parseUnitPrice(line.unitPrice);
  const exact = price && exactOf(price);
  if (!exact) return null;
  for (const article of articles) {
    if (article.number !== line.itemNumber) continue;
    if (!(["de", "en"] as const).some((language) => sameText(articleTexts(article, language).description, line.description))) continue;
    // Menge 1: der Rabatt je Einheit
    const eine = lineWithArticle({ ...line, quantity: "1" }, article, contactId, "de", mode, null);
    const discount = parseDiscount(eine.discount);
    const vomArtikel = parseUnitPrice(eine.unitPrice);
    if (!vomArtikel || exactOf(vomArtikel) !== exact || !discount || discount === "ungültig") continue;
    const einzelpreis = nachRabatt(price, discount);
    // Gerundet bleibt der Preis bei wenigen Cent derselbe
    if (exactOf(einzelpreis) === exact) continue;
    return {
      rabatt: discount.kind === "betrag" ? `${discountLabel(discount)} je Einheit` : discountLabel(discount),
      einzelpreis: einzelpreis.unitPrice,
      ...exactField(einzelpreis),
    };
  }
  return null;
}
