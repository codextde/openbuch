import { addDays, easterSunday } from "./holidays.ts";

/**
 * Geschäftstage des Eurosystems (T2, TARGET): alle Tage außer Samstag, Sonntag, Neujahr, Karfreitag, Ostermontag, 1. Mai und
 * den beiden Weihnachtstagen (EZB, „TARGET closing days“). Eine SEPA-Überweisung läuft nur an diesen Tagen; Feiertage nur
 * eines Bundeslands zählen nicht.
 */
export function istTargetTag(datum: string): boolean {
  const wochentag = new Date(`${datum}T00:00:00Z`).getUTCDay();
  if (wochentag === 0 || wochentag === 6 || ["01-01", "05-01", "12-25", "12-26"].includes(datum.slice(5))) return false;
  const ostern = easterSunday(Number(datum.slice(0, 4)));
  return datum !== addDays(ostern, -2) && datum !== addDays(ostern, 1);
}

/** Das Datum selbst, wenn es ein Bankarbeitstag ist, sonst der letzte davor */
export const targetTagBis = (datum: string): string => (istTargetTag(datum) ? datum : targetTagBis(addDays(datum, -1)));

/** Das Datum selbst, wenn es ein Bankarbeitstag ist, sonst der nächste danach */
export const targetTagAb = (datum: string): string => (istTargetTag(datum) ? datum : targetTagAb(addDays(datum, 1)));

/**
 * Ausführungsdatum, mit dem der Betrag am Fälligkeitstag beim Empfänger ist: Eine Überweisung in Euro ist spätestens am
 * folgenden Geschäftstag gutgeschrieben (§ 675s Abs. 1 Satz 1 BGB), also ein Bankarbeitstag vor dem Tag, an dem sie da sein muss.
 */
export const ausfuehrungFuerEingang = (faellig: string): string => targetTagBis(addDays(targetTagBis(faellig), -1));
