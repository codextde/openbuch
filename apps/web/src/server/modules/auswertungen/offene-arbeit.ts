import type { listQuotes } from "../rechnungen/index.ts";
import type { OpenPosition, openPositions } from "./reports.ts";

type Offen = Pick<Awaited<ReturnType<typeof openPositions>>, "receivables" | "payables">;
type Angebote = readonly Pick<Awaited<ReturnType<typeof listQuotes>>[number], "listStatus" | "currency" | "gross">[];

/** Forderungen, die in so vielen Tagen fällig werden, stehen neben den überfälligen */
export const BALD_FAELLIG_TAGE = 7;

/** Woran gerade etwas zu tun ist, für die Karte „Offene Arbeit“ der Übersicht; Angebote in Fremdwährung zählen nur in der Anzahl */
export function offeneArbeit({ receivables, payables }: Offen, angebote: Angebote, rechnungsentwuerfe: number) {
  const summe = (posten: readonly OpenPosition[]) => posten.reduce((s, p) => s + p.open, 0);
  const frueheste = (posten: readonly OpenPosition[]) => posten.map((p) => p.dueDate).sort()[0] ?? null;
  const forderungen = receivables.filter((p) => p.open > 0);
  const ueberfaellig = forderungen.filter((p) => p.daysOverdue > 0);
  const faellig = forderungen.filter((p) => p.daysOverdue <= 0 && p.daysOverdue >= -BALD_FAELLIG_TAGE);
  const zuZahlen = payables.filter((p) => p.open > 0);
  const offene = angebote.filter((a) => a.listStatus === "offen");
  return {
    rechnungsentwuerfe,
    angebotsentwuerfe: angebote.filter((a) => a.listStatus === "entwurf").length,
    angebote: { anzahl: offene.length, summe: offene.filter((a) => a.currency === "EUR").reduce((s, a) => s + a.gross, 0) },
    faellig: { anzahl: faellig.length, summe: summe(faellig) },
    ueberfaellig: { anzahl: ueberfaellig.length, summe: summe(ueberfaellig), seit: frueheste(ueberfaellig) },
    zuZahlen: { anzahl: zuZahlen.length, summe: summe(zuZahlen), naechste: frueheste(zuZahlen) },
  };
}

export type OffeneArbeit = ReturnType<typeof offeneArbeit>;
