import { arbeitskostenFelder, discountInput } from "@haben/core";
import type { ArticlePrefill } from "../../components/ArticleForm.tsx";
import type { ArtikelSuche } from "../../lib/artikel-liste.ts";
import type { Artikel } from "./ArtikelListe.tsx";

/** Vorbelegung für die Kopie: alles außer Nummer und GTIN, die nur zu einem Artikel gehören, dem Bild und den Kundenrabatten */
export function kopie(a: Artikel): ArticlePrefill {
  const { arbeitskosten, arbeitsanteil } = arbeitskostenFelder(a);
  const { description, detail, descriptionEn, detailEn, unit, kind, unitPrice, unitPriceExact, taxRate, priceIncludesTax, purchasePriceExact, zeroTax, note } =
    a;
  return {
    ...{ description, detail, descriptionEn, detailEn, unit, kind, unitPrice, unitPriceExact, taxRate, priceIncludesTax, purchasePriceExact, zeroTax, note },
    requiredFields: a.requiredFields,
    arbeitskosten,
    arbeitsanteil: arbeitsanteil && discountInput(arbeitsanteil),
  };
}

/** Export mit den Filtern der Seite */
export function csvAdresse({ archiv, art, suche, sort, dir }: ArtikelSuche): string {
  const werte = { archiv: archiv ? "true" : undefined, art, suche, sort, dir };
  return `/api/artikel/csv?${new URLSearchParams(Object.entries(werte).flatMap(([name, wert]) => (wert ? [[name, wert]] : [])))}`;
}
