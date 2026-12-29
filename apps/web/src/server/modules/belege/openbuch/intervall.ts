import type { Recurrence } from "@haben/core";

/** Tage je Abstand mit dem Spielraum, in dem ein Rechnungsdatum schwanken darf */
const ABSTAENDE: readonly { recurrence: Recurrence; von: number; bis: number }[] = [
  { recurrence: "P1W", von: 5, bis: 9 },
  { recurrence: "P2W", von: 12, bis: 16 },
  { recurrence: "P1M", von: 24, bis: 37 },
  { recurrence: "P2M", von: 53, bis: 69 },
  { recurrence: "P3M", von: 80, bis: 102 },
  { recurrence: "P6M", von: 165, bis: 200 },
  { recurrence: "P1Y", von: 340, bis: 390 },
];

/**
 * In welchem Abstand diese Belege kamen, nach dem mittleren Abstand; null, wenn es zu wenige sind oder er zu keinem Intervall
 * passt. Der mittlere statt der Durchschnitt: Ein fehlender Beleg verschiebt ihn nicht.
 */
export function intervallAus(daten: readonly string[]): Recurrence | null {
  const tage = [...new Set(daten)].sort().map((d) => Date.parse(d) / 86_400_000);
  const abstaende = tage
    .slice(1)
    .map((t, i) => t - tage[i]!)
    .sort((a, b) => a - b);
  if (abstaende.length === 0) return null;
  // Genau 28 Tage gibt es bei Monaten nur vom Februar an, zweimal hintereinander nie
  if (abstaende.length > 1 && abstaende.every((a) => a === 28)) return "P4W";
  const mittlerer = abstaende[Math.floor((abstaende.length - 1) / 2)]!;
  return ABSTAENDE.find((a) => mittlerer >= a.von && mittlerer <= a.bis)?.recurrence ?? null;
}
