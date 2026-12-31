/*
 * Wege zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (docs/anlagen-arbeitsweg.md): Strecke und Tage je Monat, die
 * Buchung zum Jahresende und ihr Storno.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { wegeBuchen, wegeStornieren } from "./buchen.ts";
export { type FahrzeugWahl, type WegeBuchung, wegeBuchungSchema, type WegeEingabe, wegeSchema } from "./eingabe.ts";
export { ArbeitswegError } from "./fehler.ts";
export { offeneWege, wegeUebersicht, type WegeZeile } from "./lesen.ts";
export { wegeSpeichern } from "./speichern.ts";
