import type { Grenze } from "./versuche.ts";

/*
 * Grenzen des öffentlichen Portals. Sie gelten für jedes Token gleich, auch für erfundene: Ob es einen Link gibt, verrät so
 * weder die Meldung noch, wann sie kommt.
 */

/** Fehlversuche je Adresse über alle Links */
export const GRENZE_IP: Grenze = { zweck: "ip", max: 20, minuten: 60 };
/** Fehlversuche je Link in kurzer Zeit */
export const GRENZE_LINK: Grenze = { zweck: "link", max: 5, minuten: 15 };
/** Fehlversuche je Link insgesamt; danach ist er gesperrt, bis der Inhaber ihn freigibt */
export const GRENZE_LINK_GESAMT: Grenze = { zweck: "link-gesamt", max: 20, minuten: 60 * 24 * 30 };
/** Einmalcodes per E-Mail je Link und je Adresse */
export const GRENZE_CODE_LINK: Grenze = { zweck: "code-link", max: 3, minuten: 60 };
export const GRENZE_CODE_IP: Grenze = { zweck: "code-ip", max: 10, minuten: 60 };
/** Nach dem Öffnen je Link: Berechnen der Auswahl, und was etwas auslöst (Antwort, Widerruf, Zahlung) */
export const GRENZE_BERECHNEN: Grenze = { zweck: "berechnen", max: 300, minuten: 10 };
export const GRENZE_ANTWORT: Grenze = { zweck: "antwort", max: 20, minuten: 60 };
/** Dateien je Link, auch Vorschau und Logo */
export const GRENZE_DATEI: Grenze = { zweck: "datei", max: 200, minuten: 10 };
/** Dasselbe Ereignis steht je Link höchstens einmal in der Stunde im Verlauf; er lässt sich nicht löschen */
export const GRENZE_VERLAUF: Grenze = { zweck: "verlauf", max: 1, minuten: 60 };
/** Eingangsbestätigungen am Tag, instanzweit, an Adressen, die weder am Angebot noch an der Annahme stehen */
export const GRENZE_FREMDE_ADRESSE: Grenze = { zweck: "fremde-adresse", max: 20, minuten: 60 * 24 };
/** Meldungen der Zahlungsdienstleister je Anbieter und Adresse; ihre Zahl hängt an der Zahl der Zahlungen */
export const GRENZE_MELDUNG: Grenze = { zweck: "zahlungsmeldung", max: 300, minuten: 10 };
