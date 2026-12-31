import type { Cents } from "./money.ts";

/*
 * Pfändungsfreier Teil des Arbeitseinkommens im Monat (§ 850c ZPO). Gegen ihn darf der Arbeitgeber nicht aufrechnen (§ 394 BGB).
 * Beträge nach den Pfändungsfreigrenzenbekanntmachungen 2025 (BGBl. 2025 I Nr. 110) und 2026 (BGBl. 2026 I Nr. 80); sie gelten
 * jeweils ab Juli.
 */

interface Grenzen {
  /** Erster Monat als Jahr x 12 + Monat */
  ab: number;
  grundbetrag: Cents;
  ersteUnterhaltspflicht: Cents;
  /** Zweite bis fünfte Unterhaltspflicht, je Person */
  weitere: Cents;
  /** Was darüber liegt, ist ganz pfändbar */
  obergrenze: Cents;
}

const monatszahl = (jahr: number, monat: number) => jahr * 12 + monat;

const GRENZEN: readonly Grenzen[] = [
  { ab: monatszahl(2025, 7), grundbetrag: 1555_00, ersteUnterhaltspflicht: 585_23, weitere: 326_04, obergrenze: 4766_99 },
  { ab: monatszahl(2026, 7), grundbetrag: 1587_40, ersteUnterhaltspflicht: 597_42, weitere: 332_83, obergrenze: 4866_30 },
];

/** Unpfändbarer Grundbetrag im Monat (§ 850c Abs. 1 ZPO); null, wo die Beträge fehlen */
export const pfaendungsgrundbetrag = (jahr: number, monat: number): Cents | null =>
  GRENZEN.findLast((x) => monatszahl(jahr, monat) >= x.ab)?.grundbetrag ?? null;

/** Unpfändbarer Teil eines Nettolohns; null vor Juli 2025, für den die Beträge nicht hinterlegt sind */
export function pfaendungsfrei(netto: Cents, unterhaltspflichten: number, jahr: number, monat: number): Cents | null {
  const g = GRENZEN.findLast((x) => monatszahl(jahr, monat) >= x.ab);
  if (!g) return null;
  const pflichten = Math.min(Math.max(unterhaltspflichten, 0), 5);
  const weitere = Math.max(pflichten - 1, 0);
  const frei = g.grundbetrag + (pflichten > 0 ? g.ersteUnterhaltspflicht : 0) + weitere * g.weitere;
  // Pfändbar ist der Mehrbetrag des auf volle 10 € abgerundeten Lohns (§ 850c Abs. 5 Satz 1 ZPO) bis auf 3/10, dazu 2/10 für die
  // erste und je 1/10 für weitere Personen. Was das Abrunden weglässt, bleibt unpfändbar
  const lohn = Math.min(netto, g.obergrenze);
  const gerundet = Math.floor(lohn / 1000) * 1000;
  const zehntel = 3 + (pflichten > 0 ? 2 : 0) + weitere;
  return lohn - Math.round((Math.max(gerundet - frei, 0) * (10 - zehntel)) / 10);
}
