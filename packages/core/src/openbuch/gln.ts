/*
 * GLN (Global Location Number) nach GS1: 13 Ziffern, die letzte ist die Prüfziffer nach Modulo 10 mit den Gewichten 1 und 3
 * von links (GS1 General Specifications, Abschnitt 7.9.1). In der E-Rechnung mit Schema 0088 (ISO/IEC 6523, EAN Location
 * Code): BT-29 beim Verkäufer, BT-46 beim Käufer, BT-71 am Lieferort.
 */

/** Ohne Leerzeichen und Bindestriche, wie sie in Stammdatenblättern stehen */
export const normalizeGln = (value: string) => value.replace(/[\s-]/g, "");

const pruefzifferStimmt = (gln: string) => {
  const summe = Array.from(gln.slice(0, 12)).reduce((s, ziffer, i) => s + Number(ziffer) * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (summe % 10)) % 10 === Number(gln[12]);
};

/** Fehlertext am Feld, null = in Ordnung; leer ist erlaubt */
export function glnProblem(value: string): string | null {
  const gln = normalizeGln(value);
  if (!gln) return null;
  if (!/^\d{13}$/.test(gln)) return "Eine GLN hat 13 Ziffern.";
  return pruefzifferStimmt(gln) ? null : "Die Prüfziffer der GLN stimmt nicht. Vergleiche sie mit dem Stammdatenblatt.";
}
