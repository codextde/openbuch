import type { Cents } from "@haben/core";

/** Betrag mit Punkt und zwei Nachkommastellen, wie ihn Mollie und PayPal erwarten */
export const alsBetrag = (cent: Cents) => `${Math.floor(cent / 100)}.${String(cent % 100).padStart(2, "0")}`;

export function inCent(wert: string): Cents | null {
  const [, euro, cent] = /^(\d{1,12})\.(\d{2})$/.exec(wert) ?? [];
  return euro === undefined || cent === undefined ? null : Number(euro) * 100 + Number(cent);
}
