import { env } from "../../env.ts";
import { GESTOERT, wennErreichbar } from "../../firmen/erreichbar.ts";
import { alleFirmen, type Firma, inFirma, istZentrale } from "../../firmen/kontext.ts";
import { firmenZurAdresse } from "../../firmen/zugang.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";

/*
 * E-Mails rund um den Zugang: Einladung, vergessenes Passwort, neue Adresse, Sicherheitshinweise. Sie gehen über den
 * eingerichteten Versand oder den Systemversand der Instanz. Im SSO-Modus gibt es keine: Die gespeicherten Adressen folgen
 * dem Anmeldedienst nicht.
 */

export const LINK_MINUTEN = { passwort: 30, email: 60, "email-zurueck": 7 * 24 * 60, zweitadresse: 24 * 60 } as const;

const systemversand = () => Boolean(env().HABEN_SYSTEM_SMTP_URL && env().HABEN_SYSTEM_MAIL_FROM);

export async function postBereit(): Promise<boolean> {
  if (ssoOnly()) return false;
  if (systemversand() || (await loadMailSettings()) !== null) return true;
  return istZentrale() && (await ersteMitVersand(alleFirmen())) !== null;
}

async function ersteMitVersand(firmen: readonly Firma[]): Promise<Firma | null> {
  for (const firma of firmen) {
    const versand = await wennErreichbar(firma, loadMailSettings);
    if (versand && versand !== GESTOERT) return firma;
  }
  return null;
}

/**
 * Die Zentrale hat keinen eigenen Versand: Ohne den der Instanz schickt eine Firma der Person, sonst die erste. Welche andere
 * Firma es gibt, erfährt so niemand.
 */
async function ueberFirma<T>(an: string, work: () => Promise<T>): Promise<T> {
  if (!istZentrale() || systemversand()) return work();
  const firma = (await ersteMitVersand(await firmenZurAdresse(an))) ?? (await ersteMitVersand(alleFirmen().slice(0, 1)));
  return firma ? inFirma(firma, work) : work();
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
  ueberFirma(an, () => send(actor, { kind: "zugang", to: an, ...brief(betreff, absaetze) }));

/** Ohne die Anfrage aufzuhalten; ein Fehler steht ohne Adresse im Log und im Protokoll der E-Mails */
export function schickeNebenbei(work: () => Promise<unknown>): void {
  void work().catch((error: unknown) => logFailure("E-Mail zum Zugang", errorCause(error)));
}

export const seite = (pfad: string) => `${baseUrl()}${pfad}`;
