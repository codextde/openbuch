import { type Blatt, blattFehler, type BlattZahl } from "@haben/core";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";

/** Ränder oben und unten */
export const RAND_ZAHLEN = ["textAb", "randUnten", "randObenFolge", "randUntenFolge"] as const satisfies readonly BlattZahl[];
/** Größe des Logos und Stelle der Anschrift */
export const FREIE_ZAHLEN = ["logoProzent", "anschriftLinks", "anschriftOben"] as const satisfies readonly BlattZahl[];

export const ALLE_ZAHLEN = [...FREIE_ZAHLEN, ...RAND_ZAHLEN];

/** Prüfung der Zahlenfelder beim Speichern; `form` gehört an das Element um die Felder */
export function useBlattPruefung(blatt: Blatt, keys: readonly BlattZahl[]) {
  return useSubmitCheck<BlattZahl>(Object.fromEntries(keys.map((key) => [key, blattFehler(blatt, key)])) as FieldErrors<BlattZahl>);
}
