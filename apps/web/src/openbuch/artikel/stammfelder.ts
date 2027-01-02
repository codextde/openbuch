import {
  type ArticleKind,
  artikelartNachEinheit,
  convertUnitPrice,
  exactOf,
  gtinProblem,
  kompakteGtin,
  type Nullsteuer,
  parseUnitPrice,
  type UnitPrice,
  unitPriceFields,
  unitPriceText,
} from "@haben/core";
import { useState } from "react";
import { marge } from "../../lib/artikel-liste.ts";

export interface Stammwerte {
  kind?: ArticleKind | undefined;
  unit?: string | undefined;
  gtin?: string | undefined;
  purchasePriceExact?: number | null | undefined;
  zeroTax?: Nullsteuer | null | undefined;
}

const UEBLICHE_EINHEIT: Record<ArticleKind, string> = { produkt: "Stk.", dienstleistung: "Std." };

/** Art, Einheit, GTIN, Einkaufspreis und die Angabe zu 0 % im Artikelformular. Die Einheit folgt der Art, solange sie niemand selbst gewählt hat. */
export function useStammfelder(initial: Stammwerte | null | undefined) {
  const [kind, setKind] = useState<ArticleKind>(initial?.kind ?? (initial?.unit ? artikelartNachEinheit(initial.unit) : "dienstleistung"));
  const [eigeneEinheit, setEinheit] = useState(initial?.unit);
  const [gtin, setGtin] = useState(initial?.gtin ?? "");
  const [einkauf, setEinkauf] = useState(typeof initial?.purchasePriceExact === "number" ? unitPriceText(unitPriceFields(initial.purchasePriceExact)) : "");
  const [zeroTax, setZeroTax] = useState(initial?.zeroTax ?? null);
  const einkaufspreis = einkauf.trim() ? parseUnitPrice(einkauf) : null;
  const einkaufFehlt = einkauf.trim() !== "" && (einkaufspreis === null || exactOf(einkaufspreis) < 0);
  return {
    kind,
    setKind,
    unit: eigeneEinheit ?? UEBLICHE_EINHEIT[kind],
    setEinheit,
    gtin,
    setGtin,
    einkauf,
    setEinkauf,
    zeroTax,
    setZeroTax,
    werte: { kind, zeroTax, gtin: kompakteGtin(gtin), purchasePriceExact: einkaufspreis && exactOf(einkaufspreis) },
    fehler: { gtin: gtinProblem(kompakteGtin(gtin)), einkauf: einkaufFehlt ? "Gib den Einkaufspreis als Betrag ein, etwa 12,50, oder lass ihn leer." : null },
  };
}
export type Stammfelder = ReturnType<typeof useStammfelder>;

/** Genauer Nettopreis: Bei glatten Cent rechnet convertUnitPrice sonst in Cent */
export const nettoPreis = (preis: UnitPrice, taxRate: number, brutto: boolean) =>
  exactOf(convertUnitPrice({ ...preis, unitPriceExact: exactOf(preis) }, taxRate, brutto ? "brutto" : "netto", "netto"));

/** „Marge 38,5 % (7,70 € je Stk.)“ unter dem Einkaufspreis; leer ohne beide Preise */
export function margeText(preis: UnitPrice | null, taxRate: number, brutto: boolean, einkauf: number | null, unit: string): string | null {
  if (!preis || einkauf === null) return null;
  const netto = nettoPreis(preis, taxRate, brutto);
  const anteil = marge(netto, einkauf);
  if (anteil === null) return null;
  const prozent = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 }).format(anteil);
  return `Marge ${prozent}: ${unitPriceText(unitPriceFields(netto - einkauf))} € je ${unit}, netto.`;
}
