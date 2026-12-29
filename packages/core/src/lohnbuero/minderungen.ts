import type { Cents } from "../money.ts";

/**
 * Beträge auf einem Verbindlichkeitskonto, die jüngste Buchung zuerst, ohne negative: Eine Nachberechnung mit Minus mindert die
 * Buchungen davor, die nächstältere zuerst. Sonst bliebe die ältere mit diesem Betrag offen, obwohl das Konto ausgeglichen ist.
 */
export function mitMinderungen(betraege: readonly Cents[]): Cents[] {
  // let: der Rest einer Minderung wandert von Buchung zu Buchung
  let minderung = 0;
  return betraege.map((betrag) => {
    const summe = betrag + minderung;
    minderung = Math.min(0, summe);
    return Math.max(0, summe);
  });
}
