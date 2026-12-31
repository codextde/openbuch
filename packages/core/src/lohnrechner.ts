import type { Cents } from "./money.ts";
import { entfernungspauschale } from "./pauschalen.ts";

/* Hilft beim Betrag eines Bezugs, dessen Höhe das Gesetz vorgibt (docs/lohn-bezuege.md) */

/**
 * Amtliche Sachbezugswerte für Mahlzeiten je Stück (§ 2 Abs. 1 und 6 SvEV: ein Dreißigstel des Monatswerts). 2025: Verordnung vom
 * 3.12.2024 (BGBl. 2024 I Nr. 394), 2026: BMF vom 10.12.2025, 2027: BGBl. 2026 I Nr. 324 und BMF vom 11.12.2026
 */
const MAHLZEITEN: Record<number, { fruehstueck: Cents; hauptmahlzeit: Cents }> = {
  2025: { fruehstueck: 2_30, hauptmahlzeit: 4_40 },
  2026: { fruehstueck: 2_37, hauptmahlzeit: 4_57 },
  2027: { fruehstueck: 2_43, hauptmahlzeit: 4_70 },
};

export const mahlzeitenwerte = (jahr: number): { fruehstueck: Cents; hauptmahlzeit: Cents } | null => MAHLZEITEN[jahr] ?? null;

/** Wert der gestellten Mahlzeiten ohne das, was die Person selbst zahlt; null, solange die Werte des Jahres fehlen */
export function mahlzeitenBetrag(jahr: number, anzahl: { fruehstueck: number; hauptmahlzeit: number }, zuzahlung: Cents): Cents | null {
  const w = mahlzeitenwerte(jahr);
  return w && Math.max(anzahl.fruehstueck * w.fruehstueck + anzahl.hauptmahlzeit * w.hauptmahlzeit - zuzahlung, 0);
}

/** Ohne Nachweis gelten bei fünf Arbeitstagen in der Woche 15 Fahrten im Monat, sonst entsprechend weniger (R 40.2 Abs. 6 LStR) */
export const fahrtageImMonat = (arbeitstageJeWoche: number): number => Math.round(arbeitstageJeWoche * 3);

/** Höchster Fahrtkostenzuschuss mit 15 % Pauschalsteuer: die Entfernungspauschale (§ 40 Abs. 2 Satz 2 Nr. 1 Buchst. b EStG) */
export const fahrtkostenHoechstens = (jahr: number, km: number, tage: number): Cents => entfernungspauschale(jahr, tage, km);
