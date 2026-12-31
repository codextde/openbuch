import { stundenLesen } from "../lohn/bezug.ts";

export type AusfallEinheit = "stunden" | "prozent";

/** Ausgefallene Stunden aus der Eingabe; Prozent beziehen sich auf die Stunden, die ausfallen können, also ohne Feiertage und Urlaub */
export function ausfallLesen(text: string, einheit: AusfallEinheit, moeglich: number): number | null {
  const wert = stundenLesen(text);
  if (einheit === "stunden" || wert === null) return wert;
  return wert > 100_00 ? null : Math.round((Math.max(moeglich, 0) * wert) / 100_00) || null;
}
