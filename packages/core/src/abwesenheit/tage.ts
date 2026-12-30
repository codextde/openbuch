import { addDays, easterSunday, publicHolidays } from "../holidays.ts";
import type { Bundesland } from "../steuernummer.ts";

/* Arbeitstage einer Person: Arbeitszeit je Wochentag und die Feiertage am Ort der Betriebsstätte */

/** Gesetzliche Feiertage einzelner Gemeinden, die `publicHolidays` auslässt */
export const OERTLICHE_FEIERTAGE = {
  friedensfest: { name: "Augsburger Friedensfest", label: "Augsburger Friedensfest, 8. August (Stadt Augsburg)", tag: (jahr: number) => `${jahr}-08-08` },
  mariaeHimmelfahrt: {
    name: "Mariä Himmelfahrt",
    label: "Mariä Himmelfahrt, 15. August (überwiegend katholische Gemeinden in Bayern)",
    tag: (jahr: number) => `${jahr}-08-15`,
  },
  fronleichnam: { name: "Fronleichnam", label: "Fronleichnam (Teile von Sachsen und Thüringen)", tag: (jahr: number) => addDays(easterSunday(jahr), 60) },
} as const satisfies Record<string, { name: string; label: string; tag: (jahr: number) => string }>;
export type OertlicherFeiertag = keyof typeof OERTLICHE_FEIERTAGE;

export interface Feiertagsregeln {
  land: Bundesland | null;
  oertlich: readonly OertlicherFeiertag[];
}

/** Feiertage eines Jahres am Ort des Betriebs, Datum zu Name */
export function feiertageAmOrt(jahr: number, { land, oertlich }: Feiertagsregeln): Map<string, string> {
  return new Map([...publicHolidays(jahr, land), ...oertlich.map((key) => [OERTLICHE_FEIERTAGE[key].tag(jahr), OERTLICHE_FEIERTAGE[key].name] as const)]);
}

const MONTAG_BIS_FREITAG = [800, 800, 800, 800, 800, 0, 0];

/** Arbeitszeit ab Montag in Hundertstelstunden; ohne Eintrag Montag bis Freitag */
export const wochenplan = (arbeitszeit: readonly number[]): readonly number[] => (arbeitszeit.some((n) => n > 0) ? arbeitszeit : MONTAG_BIS_FREITAG);
export const tageJeWoche = (arbeitszeit: readonly number[]): number => wochenplan(arbeitszeit).filter((n) => n > 0).length;
/** 0 = Montag; `wochentag` aus liquiditaet.ts beginnt mit dem Sonntag */
export const wochentagAbMontag = (tag: string): number => (new Date(`${tag}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Der spätere von zwei Tagen */
export const spaeter = (a: string, b: string): string => [a, b].sort()[1]!;

/** Alle Tage von `von` bis `bis` */
export function tageVon(von: string, bis: string): string[] {
  const start = Date.parse(`${von}T00:00:00Z`);
  const anzahl = Math.round((Date.parse(`${bis}T00:00:00Z`) - start) / 86_400_000) + 1;
  return Array.from({ length: Math.max(anzahl, 0) }, (_, i) => addDays(von, i));
}

/** Derselbe Tag `n` Monate später, am Monatsende dessen letzter Tag (§ 188 Abs. 3 BGB) */
export function plusMonate(tag: string, n: number): string {
  const [jahr, monat, t] = tag.split("-").map(Number) as [number, number, number];
  const ziel = new Date(Date.UTC(jahr, monat - 1 + n, 1));
  const letzter = new Date(Date.UTC(ziel.getUTCFullYear(), ziel.getUTCMonth() + 1, 0)).getUTCDate();
  return `${ziel.toISOString().slice(0, 8)}${String(Math.min(t, letzter)).padStart(2, "0")}`;
}

/** Zehnteltage als „12,5“ oder „30“ */
export const tageText = (zehntel: number): string => (zehntel / 10).toLocaleString("de-DE", { maximumFractionDigits: 1 });
