import { GRUND_FAELLIGER_TEIL } from "./matching-gruende.ts";
import type { OpenItem } from "./matching.ts";
import type { BasisPoints, Cents } from "./money.ts";
import { fehlendeRaten, naechsteRate, type OffeneRate, summeOffen } from "./ratenzahlung.ts";
import { vermutetesSkonto } from "./skonto-lieferant.ts";
import { skontoGezogen, type SkontoZahlfrist } from "./skonto.ts";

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

export interface MitFaelligenTeilen {
  /** Nur bei Rechnungen mit Raten oder Sicherheitseinbehalt: Beträge unter `open`, die der Kunde gerade zahlen soll (`faelligeTeile`) */
  faelligeTeile?: Cents[];
  /** Nur bei noch ganz offenen Rechnungen und Belegen in Euro: das Skonto je Stufe */
  skonto?: SkontoZahlfrist[];
  /** Beleg ohne Skontobedingungen, auf den Skonto möglich ist: Ein üblicher Satz genügt mit einem weiteren Hinweis */
  skontoVermutbar?: true;
}

/** Die nächste Rate und alle zusammen, deren Termin vorbei ist; ohne einen Teil, wenn der ganze offene Betrag fällig ist */
export function faelligeTeile(stand: readonly OffeneRate[], today: string): Cents[] {
  const beide = [naechsteRate(stand)?.open ?? 0, summeOffen(fehlendeRaten(stand, today))];
  return [...new Set(beide)].filter((betrag) => betrag > 0 && betrag < summeOffen(stand));
}

/** Weniger als offen: genau der fällige Teil sagt so viel wie der ganze Betrag, jeder andere fast nichts */
export function teilbetragHinweis(tx: { amount: Cents }, item: Pick<OpenItem, "open" | "faelligeTeile">): { score: number; reason: string }[] {
  if (item.faelligeTeile?.includes(tx.amount)) return [{ score: 50, reason: GRUND_FAELLIGER_TEIL }];
  return Math.abs(tx.amount) < Math.abs(item.open) ? [{ score: 5, reason: "Teilbetrag des offenen Betrags" }] : [];
}
