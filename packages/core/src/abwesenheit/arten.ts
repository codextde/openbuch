import { addDays } from "../holidays.ts";
import type { Fehlzeit } from "../lohnabrechnung/index.ts";
import type { Cents } from "../money.ts";
import type { Geburt } from "./mutterschutz.ts";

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
    hilfe: "Die Schutzfristen vor und nach der Geburt. Die Kasse zahlt Mutterschaftsgeld, die Firma den Rest bis zum Netto (§ 20 MuSchG)",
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
/** Was nur zu einzelnen Arten gehört; Tage JJJJ-MM-TT */
export interface AbwesenheitAngaben extends Geburt {
  /** Mutterschutz: Netto je Kalendertag, wenn es von der Rechnung abweicht, und das aus Beschäftigungen bei anderen */
  nettoJeTag?: Cents | undefined;
  weiteresNettoJeTag?: Cents | undefined;
  /** Beschäftigungsverbot: Attest (§ 16 MuSchG) oder Gefährdung, Nacht- und Mehrarbeit (§§ 4, 5, 11, 13 MuSchG); teilweise mit weniger Stunden */
  verbot?: "aerztlich" | "betrieblich" | undefined;
  teilweise?: boolean | undefined;
  /** Krank: wer die Kosten am Ende trägt, für den Erstattungsantrag */
  ursache?: "arbeitsunfall" | "dritte" | undefined;
  /** Kind krank: Vorname aus der Kinderliste der Person */
  kind?: string | undefined;
  /** Elternzeit: Zeiten mit Teilzeit im Betrieb */
  phasen?: { von: string; bis: string | null }[] | undefined;
}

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
  angaben?: AbwesenheitAngaben;
}

type Zeit = { von: string; bis: string | null };

/** Was von einer Zeit ohne die andere bleibt */
function ohneZeit(z: Zeit, weg: Zeit): Zeit[] {
  if ((weg.bis !== null && weg.bis < z.von) || (z.bis !== null && weg.von > z.bis)) return [z];
  const davor = weg.von > z.von ? [{ von: z.von, bis: addDays(weg.von, -1) }] : [];
  const danach = weg.bis !== null && (z.bis === null || weg.bis < z.bis) ? [{ von: addDays(weg.bis, 1), bis: z.bis }] : [];
  return [...davor, ...danach];
}

/** Zeiten der Abwesenheit, in denen die Person nicht arbeitet: ohne die Teilzeit in der Elternzeit */
export const ohneArbeit = (a: Pick<Abwesenheit, "von" | "bis" | "arbeitet" | "angaben">): Zeit[] =>
  a.arbeitet ? [] : (a.angaben?.phasen ?? []).reduce<Zeit[]>((zeiten, p) => zeiten.flatMap((z) => ohneZeit(z, p)), [{ von: a.von, bis: a.bis }]);

export const anTag = (a: Pick<Abwesenheit, "von" | "bis">, tag: string): boolean => a.von <= tag && (a.bis === null || tag <= a.bis);
/** Anteil des Tages, der frei ist */
export const anteil = (a: Pick<Abwesenheit, "von" | "bis" | "halbErster" | "halbLetzter">, tag: string): 0 | 0.5 | 1 =>
  !anTag(a, tag) ? 0 : (tag === a.von && a.halbErster) || (tag === a.bis && a.halbLetzter) ? 0.5 : 1;
