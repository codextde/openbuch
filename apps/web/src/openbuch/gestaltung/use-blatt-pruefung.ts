import { type Blatt, blattFehler, type BlattZahl } from "@haben/core";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";

/** Felder neben dem Briefpapier; ohne eines gelten sie nicht und halten das Speichern nicht auf */
export const RAND_ZAHLEN = ["textAb", "randUnten", "randObenFolge", "randUntenFolge"] as const satisfies readonly BlattZahl[];
export const FREIE_ZAHLEN = ["logoProzent", "anschriftLinks", "anschriftOben"] as const satisfies readonly BlattZahl[];

/** Prüfung der Zahlenfelder beim Speichern; `form` gehört an das Element um die Felder */
export function useBlattPruefung(blatt: Blatt, keys: readonly BlattZahl[]) {
  return useSubmitCheck<BlattZahl>(Object.fromEntries(keys.map((key) => [key, blattFehler(blatt, key)])) as FieldErrors<BlattZahl>);
}
