/*
 * Platzhalter im Verwendungszweck von Überweisungsvorlagen: gefüllt beim Verwenden der Vorlage, mit dem Fälligkeitstag als
 * Bezug. Neben der Schreibweise mit geschweiften Klammern gilt auch „(MONAT)“, damit übernommene Vorlagen weiter gehen.
 */

/** Länge des unstrukturierten Verwendungszwecks (EPC, Schema der DK: Ustrd höchstens 140 Zeichen) */
export const UEBERWEISUNGSZWECK_MAX = 140;

const format = (datum: string, optionen: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("de-DE", { ...optionen, timeZone: "UTC" }).format(new Date(`${datum}T00:00:00Z`));

const vormonat = (datum: string) => new Date(Date.UTC(Number(datum.slice(0, 4)), Number(datum.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);

const PLATZHALTER = {
  monat: (bezug: string) => format(bezug, { month: "long", year: "numeric" }),
  vormonat: (bezug: string) => format(vormonat(bezug), { month: "long", year: "numeric" }),
  quartal: (bezug: string) => `${Math.ceil(Number(bezug.slice(5, 7)) / 3)}. Quartal ${bezug.slice(0, 4)}`,
  jahr: (bezug: string) => bezug.slice(0, 4),
  heute: (_bezug: string, heute: string) => format(heute, { day: "2-digit", month: "2-digit", year: "numeric" }),
} as const;

export type UeberweisungsPlatzhalter = keyof typeof PLATZHALTER;

/** Für das Menü am Feld: Name und was er gerade ergibt */
export const ueberweisungsPlatzhalter = (bezug: string, heute: string) =>
  (Object.keys(PLATZHALTER) as UeberweisungsPlatzhalter[]).map((name) => ({ name, zeichen: `{${name}}`, wert: PLATZHALTER[name](bezug, heute) }));

/** Setzt die Platzhalter ein; Unbekanntes bleibt stehen. `bezug` ist der Fälligkeitstag, beide als JJJJ-MM-TT */
export function zweckAusfuellen(text: string, bezug: string, heute: string): string {
  return text.replace(/\{([a-z]+)\}|\(([A-Z]+)\)/g, (ganz, klein: string | undefined, gross: string | undefined) => {
    const name = (klein ?? gross ?? "").toLowerCase();
    return Object.hasOwn(PLATZHALTER, name) ? PLATZHALTER[name as UeberweisungsPlatzhalter](bezug, heute) : ganz;
  });
}
