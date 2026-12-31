import { stundenLesen, stundenText } from "../lohn/bezug.ts";

export type AusfallEinheit = "stunden" | "prozent";

/** Hinweis am Feld für Feiertage mit Lohn in Höhe des Kurzarbeitergeldes: nur für den Ausfall, den der Feiertag verdrängt (§ 2 Abs. 2 EFZG) */
export const feiertagHinweis = (stunden: number): string =>
  `Nur die Stunden, die an dem Feiertag auch ohne ihn ausgefallen wären, bei halber Kurzarbeit 4 von 8. In diesem Monat höchstens ${stundenText(stunden)} Stunden. Leer zahlst du den vollen Lohn.`;

/** Ausgefallene Stunden aus der Eingabe; Prozent beziehen sich auf die Stunden, die ausfallen können, also ohne Feiertage und Urlaub */
export function ausfallLesen(text: string, einheit: AusfallEinheit, moeglich: number): number | null {
  const wert = stundenLesen(text);
  if (einheit === "stunden" || wert === null) return wert;
  return wert > 100_00 ? null : Math.round((Math.max(moeglich, 0) * wert) / 100_00) || null;
}
