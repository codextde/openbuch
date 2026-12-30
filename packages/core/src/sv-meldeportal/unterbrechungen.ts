import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { monthOfDate } from "../period.ts";
import type { SvAnlass } from "./typen.ts";

/*
 * Unterbrechungen der Beschäftigung (§ 9 DEÜV, https://www.gesetze-im-internet.de/de_v/__9.html): gemeldet wird, wenn der
 * Anspruch auf Entgelt mindestens einen vollen Kalendermonat wegfällt und die Person eine Leistung wie Krankengeld bezieht,
 * in Elternzeit ist oder dient. Folgen solche Zeiten dicht aufeinander, etwa Mutterschaftsgeld und Elternzeit, meldet nur
 * die erste.
 */

export interface Unterbrechung {
  grund: "51" | "52" | "53";
  /** Erster Tag ohne Entgelt */
  von: string;
  bis: string | null;
}

const GRUND = { leistung: "51", elternzeit: "52", dienst: "53" } as const;

/** Letzter Tag des ersten vollen Kalendermonats ab dem Tag */
export function endeErsterVollerMonat(von: string): string {
  const { year, month } = monthOfDate(von);
  const { erster, letzter } = monatsgrenzen(year, month);
  if (von === erster) return letzter;
  const naechster = monthOfDate(addDays(letzter, 1));
  return monatsgrenzen(naechster.year, naechster.month).letzter;
}

/** Ob in der Zeit ein voller Kalendermonat liegt; ohne Ende ja */
export const vollerKalendermonat = (von: string, bis: string | null): boolean => bis === null || bis >= endeErsterVollerMonat(von);

function zusammen(liste: Unterbrechung[], u: Unterbrechung): Unterbrechung[] {
  const davor = liste.at(-1);
  if (!davor || (davor.bis !== null && u.von > addDays(davor.bis, 1))) return [...liste, u];
  const bis = davor.bis === null || u.bis === null ? null : [davor.bis, u.bis].sort()[1]!;
  return [...liste.slice(0, -1), { ...davor, bis }];
}

export function unterbrechungen(anlaesse: readonly SvAnlass[] = []): Unterbrechung[] {
  return anlaesse
    .flatMap((a): Unterbrechung[] =>
      (a.art === "leistung" || a.art === "elternzeit" || a.art === "dienst") && !a.angaben.arbeitet ? [{ grund: GRUND[a.art], von: a.von, bis: a.bis }] : [],
    )
    .sort((a, b) => a.von.localeCompare(b.von))
    .reduce(zusammen, [])
    .filter((u) => vollerKalendermonat(u.von, u.bis));
}
