import type { Fehlzeit } from "../lohnabrechnung/index.ts";

/* Abwesenheiten und was sie für den Lohn bedeuten (docs/lohn-abwesenheiten.md) */

interface Abwesenheitsart {
  label: string;
  /** Kürzel im Kalender */
  kurz: string;
  /** Lohn läuft weiter, bei Krankheit für sechs Wochen, oder fällt mit diesem Anlass weg */
  lohn: "weiter" | "sechs-wochen" | Fehlzeit["art"];
  hilfe: string;
}

export const ABWESENHEITSARTEN = {
  urlaub: { label: "Urlaub", kurz: "U", lohn: "weiter", hilfe: "Zählt vom Urlaubskonto. Feiertage und Tage mit ärztlichem Attest zählen nicht" },
  krank: {
    label: "Krank",
    kurz: "K",
    lohn: "sechs-wochen",
    hilfe: "Lohn für bis zu sechs Wochen je Krankheit, erst nach vier Wochen Beschäftigung (§ 3 EFZG). Danach zahlt die Krankenkasse",
  },
  krank_ohne_lohn: {
    label: "Krank ohne Lohnfortzahlung",
    kurz: "K",
    lohn: "leistung",
    hilfe: "Wenn kein Anspruch besteht, etwa bei grobem eigenem Verschulden",
  },
  kind_krank: {
    label: "Kind krank ohne Lohn",
    kurz: "KK",
    lohn: "leistung",
    hilfe: "Die Kasse zahlt Kinderkrankengeld (§ 45 SGB V). Zahlt die Firma weiter, nimm „Bezahlt frei“",
  },
  mutterschutz: {
    label: "Mutterschutz",
    kurz: "M",
    lohn: "leistung",
    hilfe: "Die Schutzfristen vor und nach der Geburt. Den Zuschuss zum Mutterschaftsgeld (§ 20 MuSchG) rechnet OpenBuch nicht aus",
  },
  beschaeftigungsverbot: {
    label: "Beschäftigungsverbot",
    kurz: "BV",
    lohn: "weiter",
    hilfe: "Die Firma zahlt Mutterschutzlohn weiter (§ 18 MuSchG) und bekommt ihn über die Umlage U2 erstattet",
  },
  elternzeit: { label: "Elternzeit", kurz: "E", lohn: "elternzeit", hilfe: "Ohne Lohn, außer die Person arbeitet in dieser Zeit in Teilzeit" },
  sonderurlaub: { label: "Bezahlt frei", kurz: "F", lohn: "weiter", hilfe: "Etwa Umzug, Hochzeit, Trauerfall (§ 616 BGB) oder nach dem Arbeitsvertrag" },
  unbezahlt: { label: "Unbezahlt frei", kurz: "UF", lohn: "unbezahlt", hilfe: "Bis zu einem Monat bleibt die Person versichert (§ 7 Abs. 3 SGB IV)" },
} as const satisfies Record<string, Abwesenheitsart>;

export type AbwesenheitsartKey = keyof typeof ABWESENHEITSARTEN;
export const ABWESENHEITSART_KEYS = Object.keys(ABWESENHEITSARTEN) as AbwesenheitsartKey[];
/** Halbe Tage gibt es nur, wo der Lohn weiterläuft und keine Frist in Kalendertagen zählt */
export const mitHalbenTagen = (art: AbwesenheitsartKey): boolean => art === "urlaub" || art === "sonderurlaub";

export interface Abwesenheit {
  id: string;
  art: AbwesenheitsartKey;
  von: string;
  /** Null, solange das Ende offen ist */
  bis: string | null;
  halbErster: boolean;
  halbLetzter: boolean;
  /** Erster Tag laut Attest oder elektronischer Meldung */
  bescheinigungAb: string | null;
  /** Dieselbe Krankheit wie in dieser Abwesenheit */
  folgtAuf: string | null;
  /** Elternzeit mit Teilzeit im Betrieb: Der Lohn läuft weiter */
  arbeitet: boolean;
}

export const anTag = (a: Pick<Abwesenheit, "von" | "bis">, tag: string): boolean => a.von <= tag && (a.bis === null || tag <= a.bis);
/** Anteil des Tages, der frei ist */
export const anteil = (a: Pick<Abwesenheit, "von" | "bis" | "halbErster" | "halbLetzter">, tag: string): 0 | 0.5 | 1 =>
  !anTag(a, tag) ? 0 : (tag === a.von && a.halbErster) || (tag === a.bis && a.halbLetzter) ? 0.5 : 1;
