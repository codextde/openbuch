import { env } from "../../env.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";

/*
 * E-Mails rund um den Zugang: Einladung, vergessenes Passwort, neue Adresse, Sicherheitshinweise. Sie gehen über den
 * eingerichteten Versand oder den Systemversand der Instanz. Im SSO-Modus gibt es keine: Die gespeicherten Adressen folgen
 * dem Anmeldedienst nicht.
 */

export const LINK_MINUTEN = { passwort: 30, email: 60, "email-zurueck": 7 * 24 * 60, zweitadresse: 24 * 60 } as const;

export async function postBereit(): Promise<boolean> {
  if (ssoOnly()) return false;
  return Boolean(env().HABEN_SYSTEM_SMTP_URL && env().HABEN_SYSTEM_MAIL_FROM) || (await loadMailSettings()) !== null;
}

const ADRESSE = /^https?:\/\/\S+$/;

/** Absätze als Text und HTML; ein Absatz aus nur einer Adresse wird zum Link */
export function brief(betreff: string, absaetze: readonly string[]) {
  const html = (absatz: string) => {
    const sicher = escapeHtml(absatz);
    return ADRESSE.test(absatz) ? `<a href="${sicher}">${sicher}</a>` : sicher.replaceAll("\n", "<br>");
  };
  return { subject: betreff, text: absaetze.join("\n\n"), html: absaetze.map((absatz) => `<p>${html(absatz)}</p>`).join("") };
}

/** Schickt einen Brief; das Ergebnis nennt den Fehler für die Oberfläche */
export const schicke = (an: string, betreff: string, absaetze: readonly string[], actor = MAIL_ACTOR) =>
  send(actor, { kind: "zugang", to: an, ...brief(betreff, absaetze) });

/** Ohne die Anfrage aufzuhalten; ein Fehler steht ohne Adresse im Log und im Protokoll der E-Mails */
export function schickeNebenbei(work: () => Promise<unknown>): void {
  void work().catch((error: unknown) => logFailure("E-Mail zum Zugang", errorCause(error)));
}

export const seite = (pfad: string) => `${baseUrl()}${pfad}`;
