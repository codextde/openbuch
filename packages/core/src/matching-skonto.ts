import type { OpenItem } from "./matching.ts";
import type { BasisPoints, Cents } from "./money.ts";
import { vermutetesSkonto } from "./skonto-lieferant.ts";
import { skontoGezogen } from "./skonto.ts";

/** Skonto, um das eine Zahlung gekürzt ist; `vermutet` ohne Bedingungen am Beleg, nur nach dem üblichen Satz */
export type GezogenesSkonto = { percent: BasisPoints; amount: Cents; vermutet?: true };

/** So wenig, dass der Betrag allein, auch mit passendem Datum, keinen Vorschlag macht: Name, IBAN oder Nummer muss dazu */
export const PUNKTE_SKONTO_VERMUTET = 29;

/** Eine Abbuchung, die auf den Cent um das Skonto eines Belegs gekürzt ist */
export function belegSkontoGezogen(
  tx: { amount: Cents; bookingDate: string },
  item: Pick<OpenItem, "open" | "skonto" | "skontoVermutbar">,
): GezogenesSkonto | undefined {
  if (item.open >= 0 || tx.amount >= 0) return undefined;
  const vereinbart = skontoGezogen(item.skonto, tx.bookingDate, -tx.amount);
  if (vereinbart || !item.skontoVermutbar) return vereinbart;
  const satz = vermutetesSkonto(-tx.amount, -item.open);
  return satz ? { ...satz, vermutet: true } : undefined;
}
