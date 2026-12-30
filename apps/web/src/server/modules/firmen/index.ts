/*
 * Mehrere Firmen in einer Installation (docs/mehrere-firmen.md): neue anlegen, archivieren und der Überblick über alle. Welche
 * Firma eine Anfrage meint und wer hinein darf, entscheidet server/firmen/.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { FirmenError, firmaBestellen, firmenAnlegen, neuStarten } from "./anlegen.ts";
export { firmenFertigstellen } from "./fertigstellen.ts";
export { type FirmaImUeberblick, type FirmenZahlen, firmenUeberblick } from "./ueberblick.ts";
export { type FirmenVerwaltung, firmaArchivieren, firmaWiederholen, firmenSeite, firmenVerwaltung } from "./verwalten.ts";
