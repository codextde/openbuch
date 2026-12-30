/*
 * Sonstige Forderungen und Verbindlichkeiten außerhalb von Rechnungen und Belegen (docs/sonstige-posten.md): ein Bestand je Posten, den Bank,
 * Kasse, Belegzahlungen und eigene Buchungen bewegen.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { type Bewegungsquelle, postenBestaende, postenBestand, type Postenbewegung, postenBewegungenVon, type Postenstand } from "./bestand.ts";
export {
  bewegungPruefen,
  ladePosten,
  type Posten,
  postenBewegung,
  postenBuchung,
  postenSichtbar,
  postenText,
  postenZielSchema,
  sperrePosten,
} from "./buchung.ts";
export { PostenError } from "./fehler.ts";
export { type PostenZurWahl, postenZurWahl } from "./lesen.ts";
