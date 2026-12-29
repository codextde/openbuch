/*
 * Benachrichtigungen je Person: Glocke in OpenBuch, gesammelte E-Mail, Mitteilung auf dem Gerät.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { benachrichtige, erledigeMeldungen, ladeBenachrichtigungen, type Meldung, setzeGelesen, ungelesen } from "./melden.ts";
export { type Person, personen } from "./personen.ts";
export { raeumeAuf, versendeMails } from "./versand.ts";
export { speichereWahl, type Wahl, wahlFuerFormular, wahlSchema } from "./wahl.ts";
