import { type Discount, discountedSelection, lineDiscountAmount, pricedAmount, roundHalfAwayFromZero } from "@haben/core";
import type { LineInput } from "../draft-schema.ts";
import { InvoiceError } from "../invoice-error.ts";

/** Position der Rechnung (Stelle in `items`) und die Menge in Tausendsteln, die eine Korrektur davon zurücknimmt */
export type Teilmenge = { stelle: number; menge: number };

/**
 * Korrekturzeilen über einen Teil der Menge, etwa zwei von fünf Stück. Preis und Rabatt in Prozent gelten je Einheit; ein fester
 * Rabatt, an der Position oder als ihr Anteil am Gesamtrabatt, mindert im Verhältnis der Mengen und steht dann an der Position.
 */
export function teilmengen(items: LineInput[], discount: Discount | null, auswahl: readonly Teilmenge[]): { lines: LineInput[]; discount: Discount | null } {
  const fest = discount?.kind === "betrag" ? discount : null;
  const lines = [...auswahl]
    .sort((a, b) => a.stelle - b.stelle)
    .map(({ stelle, menge }) => {
      const anteil = discountedSelection(items, fest, (i) => i === stelle);
      const [line] = anteil.lines;
      if (!line || menge > Math.abs(line.quantity)) throw new InvoiceError("Nimm höchstens die berechnete Menge einer Position zurück.");
      const quantity = Math.sign(line.quantity) * menge;
      if (!anteil.discount && line.discount?.kind !== "betrag") return { ...line, quantity };
      const rabatt = lineDiscountAmount(pricedAmount(line.quantity, line), line.discount) + (anteil.discount?.value ?? 0);
      const value = roundHalfAwayFromZero((rabatt * menge) / Math.abs(line.quantity));
      return { ...line, quantity, discount: value === 0 ? null : { kind: "betrag" as const, value } };
    });
  return { lines, discount: fest ? null : discount };
}
