import { erstesJahrAltersentlastung } from "../lohnsteuer/index.ts";
import { vollendetAm } from "../sozialversicherung/index.ts";
import { monatsgrenzen } from "./kalender.ts";

/*
 * Was am Alter hängt: Altersentlastungsbetrag in der Lohnsteuer und die Regelaltersgrenze, ab der andere
 * Beitragsgruppen gelten.
 */

/** Merker des PAP: 64. Lebensjahr vor Beginn des Jahres vollendet (§ 24a Satz 3 EStG), mit dem Kalenderjahr danach */
export function altersentlastung(geburtsdatum: string, jahr: number): { ALTER1: 0 | 1; AJAHR: number } {
  const AJAHR = erstesJahrAltersentlastung(geburtsdatum);
  return AJAHR <= jahr ? { ALTER1: 1, AJAHR } : { ALTER1: 0, AJAHR: 0 };
}

/** Anhebung der Regelaltersgrenze über 65 Jahre in Monaten nach Geburtsjahr (§ 235 Abs. 2 SGB VI); ab 1964 sind es 67 Jahre (§ 35) */
function anhebung(geburtsjahr: number): number {
  if (geburtsjahr < 1947) return 0;
  if (geburtsjahr <= 1958) return geburtsjahr - 1946;
  return Math.min(12 + 2 * (geburtsjahr - 1958), 24);
}

/** Tag, an dem die Regelaltersgrenze erreicht ist, JJJJ-MM-TT */
export function regelaltersgrenze(geburtsdatum: string): string {
  const [jahr, monat, tag] = geburtsdatum.split("-").map(Number) as [number, number, number];
  const monate = anhebung(jahr);
  // Gibt es den Tag im Zielmonat nicht, ist es der letzte (§ 188 Abs. 3 BGB)
  const letzter = new Date(Date.UTC(jahr + 65, monat + monate, 0)).getUTCDate();
  const geburtstag = new Date(Date.UTC(jahr + 65, monat - 1 + monate, Math.min(tag, letzter)));
  return vollendetAm(geburtstag.toISOString().slice(0, 10), 0);
}

/** Ab dem Monat nach der Regelaltersgrenze gelten andere Regeln (§ 5 Abs. 4 SGB VI, § 28 Abs. 1 Nr. 1 SGB III, § 3 Nr. 21 EStG) */
export const nachRegelaltersgrenze = (geburtsdatum: string, jahr: number, monat: number): boolean =>
  regelaltersgrenze(geburtsdatum) < monatsgrenzen(jahr, monat).erster;
