import type { VatPeriod } from "@haben/core";
import { aenderungenNachMeldung, ersetzteZeitraeume, freieQuellen } from "../modules/umsatzsteuer/index.ts";
import { voranmeldungenUeberweisen } from "../modules/zahlungen/index.ts";

interface Meldung {
  id: string;
  status: string;
}

/** Was OpenBuch auf der Seite eines Zeitraums ergänzt: Überweisung, ersetzte Meldungen, Änderungen danach, freie Buchungen */
export async function vatPeriodZusatz<R extends { id: string }>(
  period: VatPeriod,
  current: Meldung | null,
  returns: readonly Meldung[],
  posten: readonly { vatReturnId: string; offen: number }[],
  recent: readonly R[],
) {
  const ersetzte = await ersetzteZeitraeume();
  return {
    /** Offene Zahllast, die überwiesen statt eingezogen wird, mit GiroCode */
    ueberweisen: await voranmeldungenUeberweisen(posten.filter((p) => p.offen > 0).map((p) => p.vatReturnId)),
    /** Für den falschen Zeitraum gesendet und durch eine andere Anmeldung ersetzt */
    ersetzt: current !== null && ersetzte.has(current.id),
    /** Buchungen, die nach der gesendeten Anmeldung kamen */
    aenderungen: returns.some((r) => r.status === "sent") ? ((await aenderungenNachMeldung(period.year, period))[0] ?? null) : null,
    /** Freie Buchungen hinter den Kennzahlen; die übrigen Quellen stehen in `figures` */
    freieQuellen: current?.status === "sent" ? {} : await freieQuellen(period),
    recent: recent.map((r) => ({ ...r, ersetzt: ersetzte.has(r.id) })),
  };
}
