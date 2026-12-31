import { addDays } from "../holidays.ts";
import type { UvEnde } from "./uv.ts";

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
}

/** Letzter Tag, den OpenBuch noch abrechnet; bei Insolvenz und Wechsel ist das der Tag davor */
export const letzterTag = ({ art, tag }: LohnEnde): string => (art === "schliessung" || art === "ohne-beschaeftigte" ? tag : addDays(tag, -1));

const UV_GRUND = { schliessung: "UV05", "ohne-beschaeftigte": "UV07", insolvenz: "UV08", programmwechsel: "UV06" } as const satisfies Record<
  LohnEndeArt,
  UvEnde["grund"]
>;

/**
 * Grund und letzter Tag des Lohnnachweises, auch bei einem Ende am 31. Dezember (DGUV, Verfahrensbeschreibung 2.4 zum Feld Meldegrund);
 * gibt es im Jahr zwei Anlässe, zählt der frühere
 */
export function uvEndeImJahr(enden: readonly LohnEnde[], jahr: number): UvEnde | null {
  const imJahr = enden.map((e) => ({ grund: UV_GRUND[e.art], letzterTag: letzterTag(e) })).filter((e) => e.letzterTag.startsWith(`${jahr}-`));
  return imJahr.toSorted((a, b) => a.letzterTag.localeCompare(b.letzterTag))[0] ?? null;
}
