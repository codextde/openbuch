/*
 * OpenBuch-App (docs/app.md): was Server, Seiten und App gemeinsam festlegen. Ohne Serverbezug.
 */

/** Eingebauter öffentlicher OAuth-Client; andere Apps trägt der Inhaber ein (modules/mcp/oauth-apps.ts) */
export const APP_CLIENT_ID = "openbuch-app";
/** Seine feste ID in mcp_oauth_clients; daran erkennt der Server die Tokens der App */
export const APP_CLIENT_ZEILE = "6f70656e-6275-4368-8d61-70702d763031";
/** Einzige Rücksprungadresse. Für jeden anderen Client bleibt es bei https */
export const APP_REDIRECT = "de.codext.openbuch://verbunden";

/** Art der Anmeldung (`loginMethod`) an Sitzungen ihrer Web-Ansicht (server/app-sitzung.ts) */
export const APP_ANMELDUNG = "app";

/** Rechte, die die App verlangt; was davon wirkt, bestimmen bei jeder Anfrage die Rechte der Person */
export const APP_RECHTE = ["belege:anlegen", "uebersicht:lesen", "app:sitzung", "app:mitteilungen"] as const;
export type AppRecht = (typeof APP_RECHTE)[number];

/** Stand der Schnittstelle unter /api/app/; steigt nur, wenn eine ältere App damit nicht mehr zurechtkommt */
export const SCHNITTSTELLE = 1;

/** Inhalt des QR-Codes: Die App nimmt, was davor steht, als Adresse des Servers */
export const VERBINDEN_PFAD = "/app/verbinden";

/** Öffnet die App, wenn es sie auf dem Gerät gibt, und füllt dort die Adresse aus */
export const inAppOeffnen = (adresse: string): string => `de.codext.openbuch://verbinden?adresse=${encodeURIComponent(adresse)}`;

export const GERAET_MAX = 60;

/** Leer, solange es die App dort nicht gibt: Dann nennt keine Seite einen Store */
export const STORE_LINKS: Readonly<Record<"ios" | "android", string>> = {
  ios: "",
  android: "https://play.google.com/store/apps/details?id=de.codext.openbuch",
};
export const appErhaeltlich = (links: Readonly<Record<"ios" | "android", string>> = STORE_LINKS): boolean => Object.values(links).some(Boolean);

/** Ob die Seite in der Web-Ansicht der App läuft. Nur für die Oberfläche: Was eine Anfrage darf, entscheidet ihre Sitzung */
export const inOpenBuchApp = (userAgent: string | null | undefined): boolean => /(?:^|\s)OpenBuchApp\/\d/.test(userAgent ?? "");

/** Name des Geräts, wie ihn die App schickt: ohne Steuerzeichen und Umbrüche, nie leer */
export const geraetAus = (angabe: unknown): string =>
  (typeof angabe === "string"
    ? angabe
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
        .trim()
        .slice(0, GERAET_MAX)
        .trim()
    : "") || "Handy";
