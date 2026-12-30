/*
 * REST-API unter /api/v1 (#199): Kontakte und Rechnungsentwürfe für eigene Werkzeuge und Automationen, mit den
 * API-Tokens aus dem Modul mcp und einer OpenAPI-Beschreibung unter /api/v1/openapi.json. Festschreiben (samt Buchung)
 * und Versenden nur für Entwürfe einer externen Quelle mit dem Recht rechnungen:festschreiben (invoice-finalize.ts, #1918),
 * Mahnen nur für Rechnungen derselben Quelle mit rechnungen:mahnen (invoice-dunning.ts, #3562);
 * Lieferscheine derselben Quelle festschreiben mit lieferscheine:festschreiben (delivery-note-finalize.ts, #3646);
 * Belege ändern und buchen nur mit eigenen Rechten und Versionsprüfung (belege-bearbeiten.ts, #439).
 * Über dieselben Handler legen KI-Assistenten Entwürfe an (ki-entwuerfe.ts, #3885).
 * Was OpenBuch dazubringt (Storno, Dokumentenliste, Stammdaten, Wiederholungsschlüssel), liegt in openbuch/.
 * Bankumsätze mit ihren Zuordnungen nur lesen, mit bank:lesen (bankumsaetze.ts, #2857).
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { ENTWURF_TOOLS } from "./ki-entwuerfe.ts";
export { auftragEntwuerfe, auftragEntwurf, auftragVerwerfen } from "./openbuch/auftrag-entwuerfe.ts";
export { kontaktVorschlaege, kontaktVorschlagEntscheiden } from "./openbuch/kontakt-vorschlaege.ts";
export { KI_TOOLS } from "./openbuch/ki-tools.ts";
export { uploadAnfrage, uploadStandAnfrage } from "./openbuch/upload-anfrage.ts";
export { schluesselAufraeumen } from "./openbuch/wiederholung.ts";
export { openApiDocument } from "./openapi.ts";
export { API_PREFIX, handleApiRequest } from "./router.ts";
