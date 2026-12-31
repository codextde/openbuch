import { addDays } from "../holidays.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { ganzesJahr, type UvEnde, type UvTeil } from "./uv.ts";

/* Warum der Lohn in OpenBuch endet und was das für den Lohnnachweis heißt (docs/lohn-ende.md) */

export const LOHN_ENDE = {
  schliessung: { name: "Betrieb schließen", tag: "Letzter Tag des Betriebs" },
  "ohne-beschaeftigte": { name: "Letzte Beschäftigung endet, der Betrieb läuft weiter", tag: "Letzter Tag der letzten Beschäftigung" },
  insolvenz: { name: "Insolvenz", tag: "Tag, an dem das Verfahren eröffnet oder mangels Masse abgelehnt ist" },
  programmwechsel: { name: "Wechsel zu einem anderen Lohnprogramm oder Lohnbüro", tag: "Erster Tag im neuen Programm" },
} as const;

export type LohnEndeArt = keyof typeof LOHN_ENDE;

export interface LohnEnde {
  art: LohnEndeArt;
  tag: string;
  /** Insolvenzantrag mangels Masse abgelehnt statt Verfahren eröffnet */
  abgelehnt?: boolean;
  /** Nach der Insolvenz neu vergebene Unternehmensnummer */
  unternehmensnummer?: string;
}

/** Letzter Tag, den OpenBuch noch abrechnet; bei Insolvenz und Wechsel ist das der Tag davor */
export const letzterTag = ({ art, tag }: LohnEnde): string => (art === "schliessung" || art === "ohne-beschaeftigte" ? tag : addDays(tag, -1));

export const UV_GRUND = { schliessung: "UV05", "ohne-beschaeftigte": "UV07", insolvenz: "UV08", programmwechsel: "UV06" } as const satisfies Record<
  LohnEndeArt,
  UvEnde["grund"]
>;

/** Versicherter Monat, der hier abgerechnet ist */
export interface UvLohnmonat {
  monat: number;
  austritt: string | null;
}

/** Eine Fortführung bekommt nur nach eröffnetem Verfahren eine neue Nummer, nach einer Ablehnung in Ausnahmefällen (Anlage 9, Nr. 3.2.6) */
const neueNummer = (e: LohnEnde): boolean => e.art === "insolvenz" && (!e.abgelehnt || Boolean(e.unternehmensnummer));

/**
 * Lohnnachweise eines Jahres nach der DGUV-Verfahrensbeschreibung 2.4, auch bei einem Ende am 31. Dezember. Gibt es nach einem Ende
 * wieder Lohn, gilt sein Nachweis nicht: Er ist zu stornieren, das Jahr geht weiter (Kapitel 3.3.3, UV08 nach einer Ablehnung zum Feld
 * Meldegrund). Führt der Verwalter den Betrieb nach der Eröffnung fort, folgt ein zweiter Nachweis mit neuer Unternehmensnummer
 * (Anlage 9, Nr. 3.2.2). Von zwei Anlässen ohne Lohn danach zählt der frühere.
 */
export function uvTeile(enden: readonly LohnEnde[], jahr: number, unternehmensnummer: string, monate: readonly UvLohnmonat[]): UvTeil[] {
  const alle = enden.map((e) => ({ e, grund: UV_GRUND[e.art], letzterTag: letzterTag(e) })).toSorted((a, b) => a.letzterTag.localeCompare(b.letzterTag));
  const frueher = alle.findLast((x) => neueNummer(x.e) && x.letzterTag < `${jahr}-01-01`);
  const ganz = ganzesJahr(jahr, frueher ? (frueher.e.unternehmensnummer ?? "") : unternehmensnummer);
  const imJahr = alle
    .filter((x) => x.letzterTag.startsWith(`${jahr}-`))
    .map((x) => ({
      ...x,
      weiter: monate.some((m) => monatsgrenzen(jahr, m.monat).letzter > x.letzterTag && (m.austritt === null || m.austritt > x.letzterTag)),
    }));
  const schnitt = imJahr.find((x) => x.weiter && neueNummer(x.e));
  const schluss = imJahr.find((x) => !x.weiter);
  const ende = (x: (typeof imJahr)[number] | undefined): UvEnde | null => (x ? { grund: x.grund, letzterTag: x.letzterTag } : null);
  const ueberholt = (von: string, bis: string) => imJahr.find((x) => x.weiter && x !== schnitt && x.letzterTag >= von && x.letzterTag <= bis)?.grund ?? null;
  const bis = schluss?.letzterTag ?? ganz.bis;
  if (!schnitt) return [{ ...ganz, bis, ende: ende(schluss), ueberholt: ueberholt(ganz.von, bis) }];
  return [
    { ...ganz, bis: schnitt.letzterTag, ende: ende(schnitt), insolvenz: "davor", ueberholt: ueberholt(ganz.von, schnitt.letzterTag) },
    {
      ...ganz,
      von: schnitt.e.tag,
      bis,
      ende: ende(schluss),
      insolvenz: "danach",
      unternehmensnummer: schnitt.e.unternehmensnummer ?? "",
      ueberholt: ueberholt(schnitt.e.tag, bis),
    },
  ];
}
