import { type BasisPoints, type Cents, roundHalfAwayFromZero } from "../money.ts";
import { type Discount, discountBasis, discountedLineAmount, splitDocumentDiscount } from "../rabatt.ts";

/**
 * Betrag jeder Position nach Positions- und Gesamtrabatt, im Preismodus des Belegs. Ein fester Gesamtrabatt teilt sich wie in
 * discountedSelection auf, die Beträge ergeben also genau die Summe des Belegs; ein Rabatt in Prozent rundet je Position.
 */
export function positionsbetraege(lines: Parameters<typeof discountBasis>[0], discount: Discount | null): Cents[] {
  const basis = discountBasis(lines);
  const rabatte = splitDocumentDiscount(lines, discount);
  const bisher = new Map<BasisPoints, Cents>();
  return lines.map((line) => {
    const betrag = discountedLineAmount(line);
    if (!discount || line.deductionOf || line.kaution) return betrag;
    if (discount.kind === "prozent") return betrag - roundHalfAwayFromZero((betrag * discount.value) / 10_000);
    const summe = basis.get(line.taxRate)!;
    const anteil = (bis: Cents) => (summe ? roundHalfAwayFromZero((rabatte.get(line.taxRate)! * bis) / summe) : 0);
    const vorher = bisher.get(line.taxRate) ?? 0;
    bisher.set(line.taxRate, vorher + betrag);
    return betrag - (anteil(vorher + betrag) - anteil(vorher));
  });
}
