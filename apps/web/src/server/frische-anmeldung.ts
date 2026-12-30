import { UserError } from "./errors.ts";

/**
 * Frische Anmeldung für Schritte, die eine offene Sitzung dauerhaft wirken lassen: einen OAuth-Client zulassen (#96), einen
 * Passkey hinzufügen, jemanden einladen, ein API-Token anlegen oder reaktivieren, Zugänge von Inhabern ändern, ein Ziel für
 * Mails, Rechnungen oder Ereignisse eintragen, einen Link fürs Kalender-Abo erzeugen oder reaktivieren (#3937). Was Zugang
 * nimmt, geht sonst immer. Gezählt wird ab dem Anlegen der Sitzung, wie bei `freshAge` von Better Auth, das aber für alle
 * Endpunkte gälte.
 */
const FRESH_LOGIN_MINUTES = 5;
/** Fürs Senden an die Bank: Eine Anmeldung reicht für mehrere Aufträge samt PIN und TAN */
export const SENDEN_MINUTEN = 15;

export const freshLogin = (signedInAt: Date, now = Date.now(), minuten = FRESH_LOGIN_MINUTES) => now - signedInAt.getTime() < minuten * 60_000;

/** `was` beginnt den Satz, etwa „API-Tokens erzeugst du“ */
export function requireFreshLogin(signedInAt: Date, was: string, minuten = FRESH_LOGIN_MINUTES): void {
  if (freshLogin(signedInAt, undefined, minuten)) return;
  throw new UserError(
    `${was} zu deiner Sicherheit nur in den ersten ${minuten === FRESH_LOGIN_MINUTES ? "fünf" : minuten} Minuten nach der Anmeldung. Bitte melde dich ab und wieder an.`,
  );
}
