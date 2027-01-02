import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { ausgehend } from "./ausgehend.ts";

/*
 * Anmeldung bei Google, Microsoft und Dropbox mit dem eigenen Client des Betreibers: Authorization Code (RFC 6749), mit PKCE (RFC 7636),
 * wo der Anbieter das zusammen mit einem Clientschlüssel beschreibt. Für das Postfach zum Versand (modules/mail) und die Belegordner in
 * der Cloud (modules/belegordner), mit HTTP Basic auch für DATEV (modules/kanzleiversand/datev). Wofür der Zugriff ist, sagt der Dienst; was gespeichert wird, das Modul.
 */

export interface Anmeldeclient {
  clientId: string;
  clientSecret: string;
  /** Nur Microsoft; leer = jedes Verzeichnis */
  tenant: string;
}

export interface Anmeldedienst {
  name: string;
  /** Adressen der Anmeldeseite und des Tokens */
  anmeldung: string;
  token: string;
  pkce: boolean;
  /** Umfang des Zugriffs und was die Anmeldeseite dazu braucht */
  parameter: Record<string, string>;
  /** Zusätzlich beim Erneuern des Zugriffstokens */
  beimErneuern?: Record<string, string>;
  /** Client-ID und Clientschlüssel im Kopf statt im Inhalt (RFC 6749, 2.3.1) */
  basic?: boolean;
  /** Anderer Weg hinaus, etwa mit Protokoll */
  senden?: typeof ausgehend;
  /** Satzteile für Meldungen: „das Postfach“, „das Senden“ */
  worum: { was: string; recht: string };
  fehler: (text: string) => Error;
}

const TIMEOUT_MS = 20_000;
const ANMELDUNG_MS = 15 * 60_000;

/** Laufende Anmeldung, einmal verwendbar und an den Inhaber gebunden, der sie begonnen hat */
export interface Anmeldung {
  state: string;
  verifier: string;
  actor: string;
  bis: string;
}

export const neueAnmeldung = (actor: string, now: Date): Anmeldung => ({
  state: randomBytes(32).toString("hex"),
  verifier: randomBytes(48).toString("base64url"),
  actor,
  bis: new Date(now.getTime() + ANMELDUNG_MS).toISOString(),
});

export const gehoertZu = (anmeldung: Anmeldung | undefined, state: string, actor: string, now: Date): anmeldung is Anmeldung =>
  state !== "" && anmeldung?.state === state && anmeldung.actor === actor && new Date(anmeldung.bis) >= now;

export interface Rueckleitung {
  state: string;
  code: string;
  error: string;
  beschreibung: string;
}

export function anmeldeadresse(
  dienst: Anmeldedienst,
  { clientId }: Anmeldeclient,
  { state, verifier, redirectUrl }: { state: string; verifier: string; redirectUrl: string },
): string {
  const params = new URLSearchParams({
    ...{ client_id: clientId, response_type: "code", redirect_uri: redirectUrl, state },
    ...(dienst.pkce ? { code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" } : {}),
    ...dienst.parameter,
  });
  return `${dienst.anmeldung}?${params}`;
}

/** Der Anbieter nimmt den Refresh-Token nicht mehr an: widerrufen, abgelaufen oder vom Administrator gesperrt */
export class ZugriffEntzogen extends Error {}

const antwortSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive().default(3600),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
});
const fehlerSchema = z.object({ error: z.string().default(""), error_description: z.string().default("") });

/** Was der Betreiber ändern muss; ohne bekannte Ursache mit der Meldung des Anbieters */
export function anmeldefehler({ name, worum, fehler }: Anmeldedienst, { error, error_description }: z.output<typeof fehlerSchema>): Error {
  if (/AADSTS(90094|90099|65001|50105)\b/.test(error_description) || error === "consent_required" || error === "admin_policy_enforced")
    return fehler(
      `Deine Organisation erlaubt diese App bei ${name} noch nicht. Ein Administrator muss ihr dort zustimmen, danach verbindest du ${worum.was} noch einmal.`,
    );
  if (error === "access_denied") return fehler(`Die Anmeldung bei ${name} wurde abgebrochen oder ${worum.recht} nicht erlaubt.`);
  if (/AADSTS7000222\b/.test(error_description)) return fehler("Der Clientschlüssel ist abgelaufen. Lege bei Microsoft einen neuen an und trag ihn ein.");
  if (error === "invalid_client" || error === "unauthorized_client")
    return fehler(`${name} nimmt Client-ID und Clientschlüssel nicht an. Prüfe beide, auch auf Leerzeichen und abgeschnittene Zeichen.`);
  const grund = [error, error_description.split(/[\r\n]/)[0]!.slice(0, 200)].filter(Boolean).join(": ");
  return fehler(`Die Anmeldung bei ${name} ist fehlgeschlagen${grund ? ` (${grund})` : ""}.`);
}

async function token(dienst: Anmeldedienst, client: Anmeldeclient, params: Record<string, string>) {
  const nichtErreichbar = () => dienst.fehler(`${dienst.name} ist gerade nicht erreichbar. Bitte später erneut versuchen.`);
  const { clientId, clientSecret } = client;
  const basic = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString("base64");
  const response = await (dienst.senden ?? ausgehend)(dienst.token, {
    method: "POST",
    ...(dienst.basic ? { headers: { authorization: `Basic ${basic}` } } : {}),
    body: new URLSearchParams(dienst.basic ? params : { client_id: clientId, client_secret: clientSecret, ...params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw nichtErreichbar();
  });
  // Clientschlüssel und Token gehen nur an den Anbieter: Einer Weiterleitung folgt OpenBuch nicht
  if (response.status >= 300 && response.status < 400) throw nichtErreichbar();
  const daten: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fehler = fehlerSchema.safeParse(daten).data ?? { error: "", error_description: "" };
    if (params.grant_type === "refresh_token" && fehler.error === "invalid_grant") throw new ZugriffEntzogen();
    throw anmeldefehler(dienst, fehler);
  }
  const antwort = antwortSchema.safeParse(daten);
  if (!antwort.success) throw dienst.fehler(`Die Antwort von ${dienst.name} ist nicht lesbar. Bitte später erneut versuchen.`);
  return antwort.data;
}

export const erneuereToken = (dienst: Anmeldedienst, client: Anmeldeclient, refreshToken: string) =>
  token(dienst, client, { grant_type: "refresh_token", refresh_token: refreshToken, ...dienst.beimErneuern });

/** Code gegen Tokens; wirft, wenn der Zugriff nicht dauerhaft ist */
export async function tauscheCode(dienst: Anmeldedienst, client: Anmeldeclient, anfrage: { code: string; verifier: string; redirectUrl: string }) {
  const antwort = await token(dienst, client, {
    ...{ grant_type: "authorization_code", code: anfrage.code, redirect_uri: anfrage.redirectUrl },
    ...(dienst.pkce ? { code_verifier: anfrage.verifier } : {}),
  });
  return {
    ...{ rechte: (antwort.scope ?? "").split(" "), refreshToken: antwort.refresh_token, idToken: antwort.id_token },
    ...{ zugriffstoken: antwort.access_token, sekunden: antwort.expires_in },
  };
}

const idTokenSchema = z.object({
  email: z.string().optional(),
  preferred_username: z.string().optional(),
  sub: z.string().optional(),
  tid: z.string().optional(),
  oid: z.string().optional(),
});

/**
 * Adresse und unveränderliche Kennung des Kontos aus dem ID-Token, das die Token-Adresse direkt über TLS liefert (OpenID Connect Core
 * 3.1.3.7). Bei Microsoft ist `email` frei änderbar und kann ein fremdes Postfach nennen, der Anmeldename nicht; dort bestimmen
 * Verzeichnis und Objekt (`tid`, `oid`) das Konto, bei Google `sub`.
 */
export function kontoAus(anbieter: "google" | "microsoft", idToken: string | undefined): { address: string; accountId: string } | null {
  try {
    const { email, preferred_username, sub, tid, oid } = idTokenSchema.parse(JSON.parse(Buffer.from(idToken!.split(".")[1]!, "base64url").toString("utf8")));
    const adressen = anbieter === "microsoft" ? [preferred_username, email] : [email];
    const address = adressen.find((wert) => z.email().safeParse(wert).success);
    const accountId = anbieter === "microsoft" ? tid && oid && `${tid}/${oid}` : sub;
    return address && accountId ? { address, accountId } : null;
  } catch {
    return null;
  }
}

/** Der Zugriff eines Kontos bei Google, wie OpenBuch ihn für das Postfach oder für Google Drive speichert */
interface Googlezugriff {
  clientId: string;
  accountId: string | null;
}

/**
 * Ob beide Zugriffe bei Google einer sind: Google führt die Zustimmung je Konto und Projekt, und mit einem Token enden alle davon
 * (https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke). Die Nummer des Projekts steht in der Client-ID vor dem Strich.
 */
export const gemeinsamBeiGoogle = (a: Googlezugriff, b: Googlezugriff): boolean =>
  a.accountId !== null && a.accountId === b.accountId && a.clientId.split("-")[0] === b.clientId.split("-")[0];

/** Den Zugriff bei Google auch dort beenden. Scheitert es, ist er hier trotzdem weg */
export async function widerrufeGoogle(basis: string, refreshToken: string): Promise<boolean> {
  const response = await ausgehend(`${basis}/revoke`, {
    method: "POST",
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  return response?.ok ?? false;
}

/** Warum der Anbieter die Adresse dieser Instanz nicht als Weiterleitung annimmt; null = passt */
export function adressProblem(name: string, redirectUrl: string, { lokal = true, nurOeffentlich = name === "Google" } = {}): string | null {
  const { protocol, hostname } = new URL(redirectUrl);
  if (lokal && hostname === "localhost") return null;
  if (protocol !== "https:") return `${name} leitet nur zu Adressen mit https://${lokal ? " oder zu http://localhost" : ""} weiter.`;
  const oeffentlich = /\.[a-z]{2,}$/.test(hostname) && !/\.(local|localdomain|lan|home|internal|intern|box|arpa|test|example|invalid)$/.test(hostname);
  return nurOeffentlich && !oeffentlich ? `${name} leitet nur zu öffentlichen Domains weiter, nicht zu IP-Adressen oder Namen im Heimnetz.` : null;
}
