import { laufenderZeitraum, lastMonthOfPeriod, periodKey, type VatFrequencySetting, type VatPeriod, zeitraumZaehlt } from "@haben/core";
import { beginnDerBuecher } from "../modules/buchhaltung/index.ts";
import { meldetSteuerberatung } from "../modules/finanzamt/index.ts";
import {
  aeltesterOffenerZeitraum,
  aenderungenNachMeldung,
  ersetzteZeitraeume,
  ersterVoranmeldungszeitraum,
  freieQuellen,
  monatswechselHinweis,
  saveFrequency,
  unpassendeVoranmeldungen,
} from "../modules/umsatzsteuer/index.ts";
import { today } from "../today.ts";
import { voranmeldungenUeberweisen } from "../modules/zahlungen/index.ts";

/** Gibt die Steuerberatung die Meldungen ab, ist „nicht abgegeben“ keine Auskunft: Dann gilt der zuletzt abgelaufene Zeitraum */
export const offenerZeitraum = async (heute: string) => ((await meldetSteuerberatung()) ? null : aeltesterOffenerZeitraum(heute));

/** Der zuletzt abgelaufene Zeitraum; beginnen die Bücher erst danach, der laufende: Der andere wäre leer */
export async function letzterMitBuchungen(settings: readonly VatFrequencySetting[], letzter: VatPeriod | null, heute: VatPeriod): Promise<VatPeriod | null> {
  const { date } = await beginnDerBuecher();
  const danach = letzter !== null && date !== null && date.slice(0, 7) > periodKey(lastMonthOfPeriod(letzter));
  return danach ? laufenderZeitraum(settings, heute) : letzter;
}

/** Aufgabe zum Jahreswechsel (#4344); entfällt, wenn die Steuerberatung die Meldungen abgibt */
export const monatswechselAufgabe = async (...angaben: Parameters<typeof monatswechselHinweis>) =>
  (await meldetSteuerberatung()) ? null : monatswechselHinweis(...angaben);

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

/** Gibt die Steuerberatung die Meldungen ab, wird ein Zeitraum ohne Anmeldung nicht überfällig */
export const zeitraumPflichtig = async (settings: readonly VatFrequencySetting[], period: VatPeriod, kleinunternehmer: boolean, schuldetSelbst: boolean) =>
  !(await meldetSteuerberatung()) && zeitraumZaehlt(settings, await ersterVoranmeldungszeitraum(today()), period, kleinunternehmer, schuldetSelbst);

/** Speichert den Rhythmus; ohne `ersetzen` kommt zurück, welche gesendeten Voranmeldungen nicht dazu passen */
export async function rhythmusSpeichern(actor: string, { ersetzen, ...input }: Parameters<typeof saveFrequency>[1] & { ersetzen: boolean }) {
  const unpassend = ersetzen ? "" : await unpassendeVoranmeldungen(input);
  if (unpassend) return { unpassend, orphanedDrafts: [], zmGrenzen: [] };
  return { unpassend: "", ...(await saveFrequency(actor, input, ersetzen)) };
}
