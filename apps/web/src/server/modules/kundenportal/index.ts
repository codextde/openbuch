/*
 * Kundenportal: die öffentliche Seite hinter einem Kundenlink, Annahme und Ablehnung von Angeboten, Unterschrift vor Ort,
 * Rechtstexte und Widerruf. Links und ihre Grenzen liegen in kundenlinks.
 */
export { portalAngebot } from "./angebot.ts";
export { portalAnfrage, portalEingabe } from "./anfrage.ts";
export { ablehnen, annahmeAblage, annehmen, VeraltetError } from "./antwort.ts";
export { ablehnungSchema, annahmeSchema, vorOrtSchema, widerrufSchema, zahlungSchema } from "./eingaben.ts";
export { kundenlinkKarte, type KundenlinkKarteDaten } from "./karte.ts";
export { musterWiderruf, type MusterArt } from "./muster-widerruf.ts";
export { geltendeRechtstexte, rechtstext, rechtstextDatei, rechtstextSchema, rechtstextStand, saveLegalFile, saveLegalText } from "./rechtstexte.ts";
export { auftragNachAuswahl, portalBezahlen, portalDatei, portalSeite } from "./seite.ts";
export { widerrufen } from "./widerruf.ts";
export { anfrageIp } from "../kundenlinks/index.ts";
export { codeAnfordern, type Freigabe, freigabe, freigabeCookies, linkOeffnen, PORTAL_ACTOR } from "./zugang.ts";
