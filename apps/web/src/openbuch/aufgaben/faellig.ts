import { addDays } from "@haben/core";
import { formatDate } from "../../lib/format.ts";

/** Wo eine offene Aufgabe in der Liste steht */
export const ABSCHNITTE = { ueberfaellig: "Überfällig", heute: "Heute", woche: "Nächste sieben Tage", spaeter: "Später", ohne: "Ohne Datum" } as const;
export type Abschnitt = keyof typeof ABSCHNITTE;

export function abschnittVon(faelligAm: string | null, heute: string): Abschnitt {
  if (faelligAm === null) return "ohne";
  if (faelligAm < heute) return "ueberfaellig";
  if (faelligAm === heute) return "heute";
  return faelligAm <= addDays(heute, 7) ? "woche" : "spaeter";
}

/** Offene Aufgaben in den Abschnitten der Seite, leere fehlen; innerhalb bleibt die Reihenfolge der Eingabe */
export function nachAbschnitt<T extends { faelligAm: string | null }>(aufgaben: readonly T[], heute: string): { abschnitt: Abschnitt; aufgaben: T[] }[] {
  return (Object.keys(ABSCHNITTE) as Abschnitt[])
    .map((abschnitt) => ({ abschnitt, aufgaben: aufgaben.filter(({ faelligAm }) => abschnittVon(faelligAm, heute) === abschnitt) }))
    .filter((gruppe) => gruppe.aufgaben.length > 0);
}

/** Vorschläge im Feld „Erinnern“; der Zeitpunkt folgt der Fälligkeit, solange niemand einen eigenen wählt */
export const ERINNERUNGEN = [
  { key: "keine", label: "Keine" },
  { key: "tag", label: "Am Tag der Fälligkeit, 8 Uhr", tage: 0 },
  { key: "vortag", label: "Am Tag davor, 8 Uhr", tage: 1 },
  { key: "woche", label: "Eine Woche davor, 8 Uhr", tage: 7 },
  { key: "eigene", label: "Eigener Zeitpunkt" },
] as const;
export type ErinnerungKey = (typeof ERINNERUNGEN)[number]["key"];
export const ERINNERUNG_STUNDE = 8;

export interface Zeitpunkt {
  date: string;
  hour: number;
}

/** Zeitpunkt zur Wahl, null für keine Erinnerung oder ohne Fälligkeit */
export function erinnerungAm(key: ErinnerungKey, faelligAm: string | null, eigene: Zeitpunkt | null): Zeitpunkt | null {
  if (key === "eigene") return eigene;
  const wahl = ERINNERUNGEN.find((e) => e.key === key);
  return wahl && "tage" in wahl && faelligAm ? { date: addDays(faelligAm, -wahl.tage), hour: ERINNERUNG_STUNDE } : null;
}

/** Die Wahl zu einem gespeicherten Zeitpunkt, damit das Formular ihn wieder zeigt */
export function erinnerungKey(zeitpunkt: Zeitpunkt | null, faelligAm: string | null): ErinnerungKey {
  if (!zeitpunkt) return "keine";
  const treffer = (["tag", "vortag", "woche"] as const).find((key) => {
    const am = erinnerungAm(key, faelligAm, null);
    return am?.date === zeitpunkt.date && am.hour === zeitpunkt.hour;
  });
  return treffer ?? "eigene";
}

/** „Heute fällig“, „Morgen fällig“, „Seit 3 Tagen überfällig“, sonst mit Datum */
export function faelligText(faelligAm: string, heute: string): string {
  const tage = (Date.parse(faelligAm) - Date.parse(heute)) / 86_400_000;
  if (tage === 0) return "Heute fällig";
  if (tage === 1) return "Morgen fällig";
  if (tage === -1) return "Seit gestern überfällig";
  if (tage < 0) return `Seit ${-tage} Tagen überfällig`;
  return `Fällig am ${formatDate(faelligAm)}`;
}
