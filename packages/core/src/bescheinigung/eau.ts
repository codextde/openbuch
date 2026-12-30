import type { Abwesenheit } from "../abwesenheit/index.ts";
import { addDays } from "../holidays.ts";

/*
 * Krankmeldung abfragen (§ 109 SGB IV, § 5 Abs. 1a EFZG): Die Krankenkasse hält sie zum Abruf bereit, der Arbeitgeber fragt über
 * ein zertifiziertes Programm oder das SV-Meldeportal. OpenBuch sagt, wann, und hält die Antwort fest.
 */

export const EAU_ANTWORTEN = {
  angefragt: { label: "Angefragt", hilfe: "Die Antwort der Krankenkasse steht noch aus" },
  da: { label: "Liegt vor", hilfe: "Die Krankenkasse hat die Zeiten gemeldet" },
  zwischenbescheid: { label: "Zwischenmeldung", hilfe: "Die Krankenkasse prüft noch und antwortet in bis zu 14 Tagen von selbst" },
  fehlt: { label: "Nicht vorhanden", hilfe: "Die Krankenkasse kennt keine Krankmeldung. Frag die Person, ob sie beim Arzt war und wo sie versichert ist" },
  papier: { label: "Auf Papier", hilfe: "Etwa bei privater Versicherung oder einem Arzt im Ausland" },
} as const;
export type EauAntwort = keyof typeof EAU_ANTWORTEN;

export interface Eau {
  antwort: EauAntwort;
  /** Tag der Abfrage oder des Eingangs */
  am: string;
  /** Gemeldete Zeit; null, solange keine vorliegt */
  von: string | null;
  bis: string | null;
}

type Krankheit = Pick<Abwesenheit, "von" | "bis" | "bescheinigungAb">;

/** Die Praxis meldet am selben Tag, die Kasse braucht einen Tag dazu; am Tag danach lohnt die Abfrage */
const BIS_ZUR_KASSE = 2;
/** So lange hat die Krankenkasse nach einer Zwischenmeldung Zeit */
const ZWISCHENBESCHEID_TAGE = 14;

/**
 * Erster Tag, an dem die Abfrage Sinn hat; null, wenn kein Attest nötig ist. `attestAbTag` ist der Tag der Krankheit, an dem es
 * vorliegen muss: nach dem Gesetz der vierte, im Vertrag auch früher
 */
export function eauAbfrageAb(k: Krankheit, attestAbTag: number): string | null {
  if (k.bescheinigungAb) return addDays(k.bescheinigungAb, BIS_ZUR_KASSE);
  const attest = addDays(k.von, attestAbTag - 1);
  return k.bis !== null && k.bis < attest ? null : addDays(attest, BIS_ZUR_KASSE);
}

export type EauStand =
  | { stand: "unnoetig" }
  | { stand: "geplant" | "faellig"; ab: string }
  | { stand: "angefragt"; am: string }
  | { stand: "zwischenbescheid"; bis: string }
  | { stand: "fehlt" }
  /** `offenAb`: erster Tag der Krankheit, den keine Krankmeldung deckt */
  | { stand: "da"; papier: boolean; unterschiede: string[]; offenAb: string | null; naechsteAbfrage: string | null };

/** Wo eine Krankheit gerade steht; `antworten` von der ältesten zur neuesten */
export function eauStand(k: Krankheit, antworten: readonly Eau[], attestAbTag: number, heute: string): EauStand {
  const letzte = antworten.at(-1);
  if (!letzte) {
    const ab = eauAbfrageAb(k, attestAbTag);
    return ab === null ? { stand: "unnoetig" } : { stand: ab > heute ? "geplant" : "faellig", ab };
  }
  if (letzte.antwort === "angefragt") return { stand: "angefragt", am: letzte.am };
  if (letzte.antwort === "zwischenbescheid") return { stand: "zwischenbescheid", bis: addDays(letzte.am, ZWISCHENBESCHEID_TAGE) };
  if (letzte.antwort === "fehlt") return { stand: "fehlt" };
  const belegt = antworten.flatMap((a) => (a.von && a.bis ? [{ von: a.von, bis: a.bis }] : []));
  const erster = belegt.map((b) => b.von).sort()[0]!;
  const letzter = belegt
    .map((b) => b.bis)
    .sort()
    .at(-1)!;
  // Offen ist das Ende erst, wenn die gemeldete Zeit vorbei ist
  const offen = k.bis === null ? letzter < heute : k.bis > letzter;
  const offenAb = offen ? addDays(letzter, 1) : null;
  return {
    stand: "da",
    papier: letzte.antwort === "papier",
    unterschiede: [
      ...(erster > addDays(k.von, attestAbTag - 1) ? ["beginn"] : []),
      ...(erster < k.von ? ["frueher"] : []),
      ...(k.bis !== null && k.bis < letzter ? ["laenger"] : []),
    ],
    offenAb,
    naechsteAbfrage: offenAb && addDays(offenAb, BIS_ZUR_KASSE),
  };
}
