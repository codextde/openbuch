/* Öffentliche Schnittstelle der Erweiterungen von OpenBuch an den Belegen; index.ts gibt sie weiter */
export { eigenbelegSchema, eigenbelegZumUmsatz, ladeBelegZumUmsatz, offeneBelegeZumUmsatz } from "./umsatz-beleg.ts";
export { abbuchungenZumFremdbeleg, bucheFremdbelegMitUmsatz, fremdbelegBuchenSchema, fremdbelegSchema } from "./fremdbeleg.ts";
export { belegText } from "./beleg-text.ts";
export { merkeUmsatz, umsatzZurReferenz } from "./umsatz-referenz.ts";
export { bucheKassenausgabe, kassenausgabeSchema } from "./kassenausgabe.ts";
