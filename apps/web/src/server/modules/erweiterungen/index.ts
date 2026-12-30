/*
 * Erweiterungen: Stand aller Verbindungen zu anderen Diensten auf einen Blick, Trennen an einer Stelle.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { erweiterungenStand, erweiterungTrennen, QUELLNAMEN, type QuelleName, type Verbindung } from "./stand.ts";
