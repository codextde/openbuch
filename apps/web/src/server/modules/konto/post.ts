import { and, eq, isNull, ne } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { env } from "../../env.ts";
import { GESTOERT, wennErreichbar } from "../../firmen/erreichbar.ts";
import { aktuelleFirma, alleFirmen, type Firma, inFirma, inZentrale, istZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { einzigeFirma } from "../../firmen/zugang.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../mail/index.ts";

/*
 * E-Mails rund um den Zugang: Einladung, vergessenes Passwort, neue Adresse, Sicherheitshinweise. Sie gehen über den
 * eingerichteten Versand oder den Systemversand der Instanz. Im SSO-Modus gibt es keine: Die gespeicherten Adressen folgen
 * dem Anmeldedienst nicht.
 *
 * Mit mehreren Firmen gilt ein Zugang in allen, und im Postausgang einer Firma liest deren Inhaber mit. Über eine Firma geht deshalb nur,
 * was jemanden betrifft, der zu keiner anderen gehört; sonst bleibt der Versand der Installation, und ohne ihn geht nichts hinaus.
 */

export const LINK_MINUTEN = { passwort: 30, email: 60, "email-zurueck": 7 * 24 * 60, zweitadresse: 24 * 60 } as const;

export const systemversand = () => Boolean(env().HABEN_SYSTEM_SMTP_URL && env().HABEN_SYSTEM_MAIL_FROM);

/** Die Firma, über deren Zugang es geht; null ist der Versand der Installation */
type Postweg = { firma: Firma | null };

async function hier(): Promise<Postweg | null> {
  if ((await loadMailSettings()) !== null) return { firma: aktuelleFirma() };
  return systemversand() ? { firma: null } : null;
}

async function postweg(konto?: string): Promise<Postweg | null> {
  if (ssoOnly()) return null;
  if (konto === undefined || !mehrereFirmen()) return hier();
  if (systemversand()) return { firma: null };
  const firma = await einzigeFirma(konto);
  return firma && (await ersteMitVersand([firma])) ? { firma } : null;
}

async function ersteMitVersand(firmen: readonly Firma[]): Promise<Firma | null> {
  for (const firma of firmen) {
    const versand = await wennErreichbar(firma, loadMailSettings);
    if (versand && versand !== GESTOERT) return firma;
  }
  return null;
}

/** Ob E-Mails hinausgehen; mit `konto`, ob die zu diesem Zugang ihn erreichen */
export const postBereit = async (konto?: string): Promise<boolean> => (await postweg(konto)) !== null;

/** Ob überhaupt jemand einen Link bekommen kann. Wer genau, sagt die Anmeldeseite nicht */
export async function postMoeglich(): Promise<boolean> {
  if (await postBereit()) return true;
  return !ssoOnly() && istZentrale() && (await ersteMitVersand(alleFirmen())) !== null;
}

/**
 * Vor einem Link zum Zugang: ob er ihn erreicht und ob ihn in der Firma, die ihn schickt, ein anderer Inhaber lesen kann. Das zählt vor
 * der nächsten Firma (firmen/eigener-zugang.ts).
 */
export async function linkweg(konto: string): Promise<{ mitlesbar: boolean } | null> {
  const weg = await postweg(konto);
  if (!weg?.firma) return weg && { mitlesbar: false };
  const { user } = schema;
  const andere = await inFirma(weg.firma, () =>
    db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.role, "inhaber"), ne(user.id, konto), isNull(user.lockedAt)))
      .limit(1),
  );
  return { mitlesbar: andere.length > 0 };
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

/** Schickt einen Brief der gewählten Firma; das Ergebnis nennt den Fehler für die Oberfläche */
export const schicke = (an: string, betreff: string, absaetze: readonly string[], actor = MAIL_ACTOR) =>
  send(actor, { kind: "zugang", to: an, ...brief(betreff, absaetze) });

/** Schickt einen Brief zum Zugang `konto`, wohin auch immer; null, wenn es dafür keinen Weg gibt */
export async function schickeZumKonto(konto: string, an: string, betreff: string, absaetze: readonly string[]) {
  const weg = await postweg(konto);
  const work = () => schicke(an, betreff, absaetze);
  return weg && (weg.firma ? inFirma(weg.firma, work) : inZentrale(work));
}

/** Ohne die Anfrage aufzuhalten; ein Fehler steht ohne Adresse im Log und im Protokoll der E-Mails */
export function schickeNebenbei(work: () => Promise<unknown>): void {
  void work().catch((error: unknown) => logFailure("E-Mail zum Zugang", errorCause(error)));
}

export const seite = (pfad: string) => `${baseUrl()}${pfad}`;
