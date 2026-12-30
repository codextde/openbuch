import { isKapitalgesellschaft, type Rechtsform } from "@haben/core";

/*
 * Konten für Zahlungen, die auf keinem Geschäftskonto ankommen. OpenBuch legt sie beim ersten Mal selbst an, immer unter derselben
 * Kennung, damit zwei gleichzeitige Einträge nicht zwei Konten anlegen. In der Tabelle sind sie privat (purpose), haben also weder
 * Bankbestand noch Abruf; wohin sie buchen, steht in modules/bank/openbuch/ohne-geld.ts.
 */

/** Geld kam an den Inhaber oder Gesellschafter oder von ihm */
export const PRIVATES_KONTO = "0b0c0000-0000-4000-8000-000000000001";
export const privatesKontoName = (rechtsform: Rechtsform): string =>
  `${rechtsform === "eg" ? "Mitglied" : isKapitalgesellschaft(rechtsform) ? "Gesellschafter" : "Privat"} (ohne Bankabruf)`;
/** Rechnung und Guthaben desselben Kunden gegeneinander */
export const VERRECHNUNGSKONTO = "0b0c0000-0000-4000-8000-000000000002";
/** Vom Kunden einbehaltene Bauabzugsteuer (§ 48 EStG) */
export const BAUABZUGSKONTO = "0b0c0000-0000-4000-8000-000000000003";

/** Umsätze hier entstehen nur an der Rechnung, immer mit ihrer Zuordnung, und gehen nur mit ihr zurück (zahlungZuruecknehmen) */
export const KONTEN_NUR_AN_DER_RECHNUNG: readonly string[] = [VERRECHNUNGSKONTO, BAUABZUGSKONTO];

export const KONTEN_OHNE_BANK: readonly string[] = [PRIVATES_KONTO, VERRECHNUNGSKONTO, BAUABZUGSKONTO];
