import { addDays } from "../holidays.ts";
import { monthOfDate } from "../period.ts";
import { monatsgrenzen } from "./kalender.ts";

/*
 * Zeiten ohne Lohn, während das Arbeitsverhältnis weiterläuft, und ihre Sozialversicherungstage (Gemeinsame Verlautbarung zum
 * Fortbestand des Versicherungsverhältnisses bei Arbeitsunterbrechungen vom 12.03.2013): Mit einer Leistung wie Krankengeld, in
 * der Elternzeit und im Dienst gibt es keine (§ 7 Abs. 3 Satz 3 SGB IV); unbezahlt frei zählt bis zu einem Monat mit, auch für
 * die Jahresgrenzen nach § 23a Abs. 3 SGB IV (Abschnitt 2 der Verlautbarung).
 */

export interface Fehlzeit {
  art: "leistung" | "elternzeit" | "dienst" | "unbezahlt";
  /** Erster Tag ohne Lohn */
  von: string;
  /** Letzter Tag; null, solange er nicht feststeht */
  bis: string | null;
}

/** Tag, an dem die Beschäftigung ohne Entgelt nach einem Monat als beendet gilt; null, wenn die Freistellung kürzer ist */
export function endeDesFortbestands(von: string, bis: string | null): string | null {
  const { year, month } = monthOfDate(von);
  const letzter = monatsgrenzen(month === 12 ? year + 1 : year, (month % 12) + 1).letzter;
  const gleicherTag = `${letzter.slice(0, 8)}${von.slice(8)}`;
  const ende = gleicherTag > letzter ? letzter : addDays(gleicherTag, -1);
  return bis === null || bis > ende ? ende : null;
}

/** Folgt unbezahlt auf unbezahlt, läuft derselbe Monat weiter; nach Krankengeld oder Elternzeit beginnt er neu (Abschnitt 1.8) */
function zusammen(liste: Fehlzeit[], f: Fehlzeit): Fehlzeit[] {
  const davor = liste.at(-1);
  if (davor?.art !== "unbezahlt" || f.art !== "unbezahlt" || davor.bis === null || addDays(davor.bis, 1) !== f.von) return [...liste, f];
  return [...liste.slice(0, -1), { ...davor, bis: f.bis }];
}

export interface Monatstage {
  /** Sozialversicherungstage, im ganzen Monat 30 (§ 223 Abs. 2 SGB V, § 123 SGB VI) */
  svTage: number;
  /**
   * Tage, auf die sich der laufende Lohn verteilt. Weniger als `svTage`, wenn die Versicherung nach einem unbezahlten Monat
   * endete und im selben Monat neu beginnt: Der Lohn danach lässt sich nicht auf die Zeit davor verlagern (Abschnitt 2)
   */
  lohntage: number;
  /** Zusammenhängende Zeiten mit Lohn */
  lohnzeiten: { von: string; bis: string }[];
}

const drin = (f: Fehlzeit, tag: string) => f.von <= tag && (f.bis === null || tag <= f.bis);

/** Tage der Beschäftigung von `von` bis `bis` in einem Monat, ohne die Fehlzeiten */
export function monatstage(von: string, bis: string, fehlzeiten: readonly Fehlzeit[] = []): Monatstage {
  const { year, month } = monthOfDate(von);
  const imMonat = Number(monatsgrenzen(year, month).letzter.slice(8));
  const alle = Array.from({ length: Number(bis.slice(8)) - Number(von.slice(8)) + 1 }, (_, i) => addDays(von, i));
  const liste = [...fehlzeiten].sort((a, b) => a.von.localeCompare(b.von)).reduce(zusammen, []);
  const ohneVersicherung = (tag: string) =>
    liste.some((f) => drin(f, tag) && (f.art !== "unbezahlt" || tag > (endeDesFortbestands(f.von, f.bis) ?? "9999-12-31")));
  const bezahlt = alle.filter((tag) => !liste.some((f) => drin(f, tag)));
  const versichert = alle.filter((tag) => !ohneVersicherung(tag));
  const beendet = alle.some((tag) => ohneVersicherung(tag) && liste.some((f) => f.art === "unbezahlt" && drin(f, tag)));
  const zaehle = (tage: string[]) => (tage.length === imMonat ? 30 : Math.min(tage.length, 30));
  return {
    svTage: zaehle(versichert),
    lohntage: zaehle(beendet ? bezahlt : versichert),
    lohnzeiten: bezahlt
      .filter((tag, i) => i === 0 || addDays(bezahlt[i - 1]!, 1) !== tag)
      .map((erster) => ({ von: erster, bis: bezahlt.find((tag) => tag >= erster && !bezahlt.includes(addDays(tag, 1)))! })),
  };
}
