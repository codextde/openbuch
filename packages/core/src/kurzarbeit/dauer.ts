import { naechsterWerktag } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import type { Bundesland } from "../steuernummer.ts";

/*
 * Bezugsdauer des Kurzarbeitergeldes (§ 104 SGB III, https://www.gesetze-im-internet.de/sgb_3/__104.html): längstens zwölf Monate ab dem
 * ersten Monat, für den der Betrieb gezahlt hat. Ein Monat ohne Zahlung verlängert sie um sich selbst (Abs. 2), nach drei Monaten
 * ohne beginnt eine neue (Abs. 3). Die Verordnung zur Bezugsdauer erlaubt bis zu 24 Monate, längstens bis zum 31.12.2026; ab Januar
 * 2027 gelten wieder zwölf, auch wenn sie dann schon verbraucht sind.
 */

/** Letzter Monat, für den die verlängerte Bezugsdauer gilt */
const VERLAENGERT_BIS = "2026-12";
export const KUG_DAUER = { gesetzlich: 12, verlaengert: 24 } as const;

export interface Bezugsdauer {
  /** Erster Monat der laufenden Bezugsdauer, JJJJ-MM */
  beginn: string;
  /** Der wievielte Monat mit Zahlung `monat` darin ist */
  nummer: number;
  hoechstens: number;
}

const zahl = (monat: string) => Number(monat.slice(0, 4)) * 12 + Number(monat.slice(5, 7)) - 1;

/** Bezugsdauer im Monat `monat` (JJJJ-MM) nach den Monaten, für die der Betrieb davor schon gezahlt hat */
export function bezugsdauer(gezahlt: readonly string[], monat: string): Bezugsdauer {
  const folge = [...new Set([...gezahlt.filter((m) => m < monat), monat])].toSorted();
  // Zwischen zwei Monaten mit Zahlung liegen drei oder mehr ohne: Ab dem späteren zählt es neu
  const start = folge.findLastIndex((m, i) => i === 0 || zahl(m) - zahl(folge[i - 1]!) > 3);
  return { beginn: folge[start]!, nummer: folge.length - start, hoechstens: monat <= VERLAENGERT_BIS ? KUG_DAUER.verlaengert : KUG_DAUER.gesetzlich };
}

/**
 * Letzter Tag für den Leistungsantrag eines Monats: drei Kalendermonate nach seinem Ende (§ 325 Abs. 3 SGB III), am Wochenende oder
 * Feiertag der nächste Werktag (§ 26 Abs. 3 SGB X). Danach verfällt der Anspruch.
 */
export function kugAntragsfrist(jahr: number, monat: number, land: Bundesland | null): string {
  const [j, m] = monat > 9 ? [jahr + 1, monat - 9] : [jahr, monat + 3];
  return naechsterWerktag(monatsgrenzen(j, m).letzter, land);
}

/** Anteil der Beschäftigten ohne Auszubildende, der mehr als 10 % Entgelt verliert; ein Drittel muss es sein (§ 96 Abs. 1 Nr. 4 SGB III) */
export function mindesterfordernis(
  beschaeftigte: number,
  monate: readonly { soll: number; ist: number }[],
): { betroffen: number; noetig: number; erfuellt: boolean } {
  const betroffen = monate.filter((m) => (m.soll - m.ist) * 10 > m.soll).length;
  const noetig = Math.ceil(beschaeftigte / 3);
  return { betroffen, noetig, erfuellt: betroffen >= noetig && betroffen > 0 };
}
