/*
 * Schnittstelle der OpenBuch-App unter /api/app/: Web-Ansicht anmelden, Kennzahlen, Mitteilungen, Verbindung. Verbinden und Tokens liegen im
 * OAuth-Server (modules/mcp), Geräte und Sitzungen daneben im Server (app-geraete.ts, app-sitzung.ts).
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { appEinstellung, meineGeraete } from "./einstellung.ts";
export { infoAnfrage, kennzahlenAnfrage, mitteilungenAnfrage, oeffnenAnfrage, sitzungAnfrage, trennenAnfrage, verbindungAnfrage } from "./endpunkte.ts";
