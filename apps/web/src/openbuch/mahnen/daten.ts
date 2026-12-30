import type { getKundenMahnplan, getMahnplan } from "../../server/functions/openbuch-mahnlauf.ts";

export type FirmenMahnplan = Awaited<ReturnType<typeof getMahnplan>>;
export type KundenMahnplan = Awaited<ReturnType<typeof getKundenMahnplan>>;
/** Aus den Firmendaten: gilt, solange ein Feld im Plan leer ist */
export type Einstellungen = FirmenMahnplan["einstellungen"];
