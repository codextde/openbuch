import type { BasisPoints } from "../money.ts";
import { ACCOUNTS, type Kontenrahmen } from "../kontenplan.ts";

/*
 * Umsätze und innergemeinschaftliche Erwerbe zu 16 % und 5 %. Die Sätze galten für Leistungen vom 1. Juli bis 31. Dezember 2020
 * (§ 28 Abs. 1 und 2 UStG, tax-rate.ts). Heute braucht sie, wer eine Rechnung von damals berichtigt oder bei Ist-Versteuerung
 * erst jetzt bezahlt bekommt. Das Finanzamt will sie getrennt, mit selbst gerechneter Steuer:
 * - Voranmeldung 2026: Kz 35 und 36 (Zeile 16), Erwerbe Kz 95 und 98 (Zeile 28),
 *   https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.pdf
 * - Umsatzsteuererklärung 2026: Kz 155 und 156 (Zeile 33), Erwerbe Kz 798 und 799 (Zeile 60),
 *   https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-muster-USt-erklaerung-2026.pdf
 */

export const ANDERE_SAETZE = [1600, 500] as const;
export type AndererSatz = (typeof ANDERE_SAETZE)[number];

export const istAndererSatz = (rate: BasisPoints): rate is AndererSatz => rate === 1600 || rate === 500;

export const ERLOES_SCHLUESSEL_ANDERE = { 1600: "USt16", 500: "USt5" } as const;
export const ERWERB_SCHLUESSEL_ANDERE = { 1600: "IGE16", 500: "IGE5" } as const;

export const istErloesSchluesselAndere = (taxCode: string | null | undefined): boolean => taxCode === "USt16" || taxCode === "USt5";
export const istErwerbSchluesselAndere = (taxCode: string | null | undefined): boolean => taxCode === "IGE16" || taxCode === "IGE5";

/** Satz zum Steuerschlüssel einer Erlöszeile; was keinen Satz hat, zählt als 0 % */
export const satzZumErloesSchluessel = (taxCode: string | null | undefined): BasisPoints =>
  taxCode === "USt19" ? 1900 : taxCode === "USt7" ? 700 : taxCode === "USt16" ? 1600 : taxCode === "USt5" ? 500 : 0;

/**
 * Alle Konten der noch nicht fälligen Umsatzsteuer, zu 19 %, 7 % und den Sätzen von 2020. Je Buchung nach ihrem Kontenrahmen:
 * Nach einem Wechsel bucht die Zahlung im neuen.
 */
export const nichtFaelligeUstKonten = (kontenrahmen: Kontenrahmen): Set<string> => {
  const { ustNichtFaellig, andererSatz } = ACCOUNTS[kontenrahmen];
  return new Set([...Object.values<string>(ustNichtFaellig), andererSatz.ustNichtFaellig]);
};

/** Umsatzsteuerkonten ohne Satz, die Haben nur für 16 % und 5 % bebucht; auch ein übernommenes Journal nutzt sie */
export const ustKontenAndererSatz = (kontenrahmen: Kontenrahmen): string[] => {
  const { ust, ustNichtFaellig } = ACCOUNTS[kontenrahmen].andererSatz;
  return [ust, ustNichtFaellig];
};

/** Ob eine Zeile Erlös oder Steuer zu 16 % oder 5 % ist: Ihre Konten nennen keinen Satz, der Schlüssel entscheidet */
export function umsatzAndererSatz(kontenrahmen: Kontenrahmen, zeile: { account: string; taxCode?: string | null | undefined }): "erloes" | "ust" | null {
  if (!istErloesSchluesselAndere(zeile.taxCode)) return null;
  if (ustKontenAndererSatz(kontenrahmen).includes(zeile.account)) return "ust";
  return zeile.account === ACCOUNTS[kontenrahmen].andererSatz.erloese ? "erloes" : null;
}
