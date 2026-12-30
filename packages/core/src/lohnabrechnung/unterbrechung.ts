import { addDays, publicHolidays } from "../holidays.ts";
import type { Bundesland } from "../steuernummer.ts";
import type { Fehlzeit } from "./fehlzeiten.ts";

/*
 * Großbuchstabe U (§ 41 Abs. 1 Satz 5 EStG): Fällt der Anspruch auf Arbeitslohn für mindestens fünf aufeinander folgende
 * Arbeitstage weg, steht das je Unterbrechung einmal im Lohnkonto und als Anzahl in der Lohnsteuerbescheinigung (R 41.2 LStR).
 */

const MONTAG_BIS_FREITAG = [1, 1, 1, 1, 1, 0, 0];

/** Arbeitstage ohne Lohn, höchstens so viele, wie für den Buchstaben nötig sind */
function arbeitstage(von: string, bis: string, woche: readonly number[], land: Bundesland | null): number {
  const zaehle = (tag: string, n: number): number => {
    if (tag > bis || n >= 5) return n;
    const wochentag = (new Date(`${tag}T00:00:00Z`).getUTCDay() + 6) % 7;
    const frei = publicHolidays(Number(tag.slice(0, 4)), land).has(tag) || !woche[wochentag];
    return zaehle(addDays(tag, 1), frei ? n : n + 1);
  };
  return zaehle(von, 0);
}

/** Unterbrechungen des Jahres, die den Buchstaben verlangen; ohne Lücke aufeinander folgende Zeiten sind eine */
export function grossbuchstabenU(
  jahr: number,
  fehlzeiten: readonly Fehlzeit[],
  arbeitszeit: readonly number[],
  land: Bundesland | null,
  austritt: string | null = null,
): { von: string; bis: string }[] {
  const ende = austritt !== null && austritt < `${jahr}-12-31` ? austritt : `${jahr}-12-31`;
  const woche = arbeitszeit.some((n) => n > 0) ? arbeitszeit : MONTAG_BIS_FREITAG;
  return fehlzeiten
    .map((f) => ({ von: f.von < `${jahr}-01-01` ? `${jahr}-01-01` : f.von, bis: f.bis === null || f.bis > ende ? ende : f.bis }))
    .filter((f) => f.von <= f.bis)
    .sort((a, b) => a.von.localeCompare(b.von))
    .reduce<{ von: string; bis: string }[]>((liste, f) => {
      const davor = liste.at(-1);
      if (!davor || f.von > addDays(davor.bis, 1)) return [...liste, f];
      return [...liste.slice(0, -1), { von: davor.von, bis: davor.bis > f.bis ? davor.bis : f.bis }];
    }, [])
    .filter((f) => arbeitstage(f.von, f.bis, woche, land) >= 5);
}
