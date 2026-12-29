import type { Cents } from "./money.ts";

/*
 * Gesetzlicher Mindestlohn je Zeitstunde (§ 1 Abs. 2 MiLoG): 2025 nach der Vierten, 2026 und 2027 nach der Fünften
 * Mindestlohnanpassungsverordnung (BGBl. 2023 I Nr. 321, BGBl. 2025 I Nr. 268, https://www.gesetze-im-internet.de/milov5/).
 */
const MINDESTLOHN: Record<number, Cents> = { 2025: 12_82, 2026: 13_90, 2027: 14_60 };

export const mindestlohn = (jahr: number): Cents | null => MINDESTLOHN[jahr] ?? null;

/**
 * Monatslohn, der bei gleichbleibender Wochenarbeitszeit den Mindestlohn erreicht: Stunden der Woche mal 52 durch 12.
 * `woche` in Hundertstelstunden. Null ohne Angabe der Arbeitszeit oder ohne Wert für das Jahr.
 */
export function mindestlohnImMonat(jahr: number, woche: number): Cents | null {
  const satz = mindestlohn(jahr);
  return satz === null || woche <= 0 ? null : Math.ceil((satz * woche * 52) / 1200);
}
