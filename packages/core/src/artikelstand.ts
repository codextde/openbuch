import type { ExactPrice } from "./exact-price.ts";

/**
 * Preis und Texte des Artikels in dem Moment, in dem eine Position ihn übernommen oder bestätigt hat, in der Sprache des
 * Belegs. Ändert sich der Artikel danach, sagt der Vergleich, was sich geändert hat, auch wenn die Position von Hand abweicht.
 */
export interface Artikelstand {
  price: ExactPrice;
  priceIncludesTax: boolean;
  description: string;
  detail: string;
}
