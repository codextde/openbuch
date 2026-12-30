import { createHash } from "node:crypto";
import { z } from "zod";
import { env } from "../../../env.ts";
import { MailError } from "../errors.ts";

/*
 * Anmeldung bei Google und Microsoft mit dem eigenen Client des Betreibers: Authorization Code mit PKCE (RFC 7636), nur mit dem Recht zu
 * senden. Die Adresse des Postfachs kommt aus dem ID-Token, das die Token-Adresse direkt über TLS liefert (OpenID Connect Core 3.1.3.7);
 * das Recht, das Postfach zu lesen, braucht OpenBuch dafür nicht.
 */

export type Postfachanbieter = "google" | "microsoft";
export const ANBIETER_NAME: Record<Postfachanbieter, string> = { google: "Google", microsoft: "Microsoft" };

export interface Postfachclient {
  clientId: string;
  clientSecret: string;
  /** Nur Microsoft; leer = jedes Verzeichnis */
  tenant: string;
}

const TIMEOUT_MS = 20_000;
const SENDERECHT = { google: "https://www.googleapis.com/auth/gmail.send", microsoft: "https://graph.microsoft.com/Mail.Send" };

const google = () => env().MAILPOSTFACH_URL;
const microsoft = (tenant: string) => `${env().MAILPOSTFACH_URL ?? "https://login.microsoftonline.com"}/${encodeURIComponent(tenant || "common")}/oauth2/v2.0`;
const tokenAdresse = (anbieter: Postfachanbieter, tenant: string) =>
  anbieter === "google" ? `${google() ?? "https://oauth2.googleapis.com"}/token` : `${microsoft(tenant)}/token`;

export function anmeldeadresse(
  anbieter: Postfachanbieter,
  client: Postfachclient,
  { state, verifier, redirectUrl }: { state: string; verifier: string; redirectUrl: string },
): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    response_type: "code",
    redirect_uri: redirectUrl,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // Google gibt den dauerhaften Zugriff (Refresh-Token) nur mit „offline“ und nach erneuter Zustimmung heraus
    ...(anbieter === "google"
      ? { scope: `openid email ${SENDERECHT.google}`, access_type: "offline", prompt: "consent" }
      : { scope: `openid email profile offline_access ${SENDERECHT.microsoft}`, prompt: "select_account" }),
  });
  const adresse = anbieter === "google" ? `${google() ?? "https://accounts.google.com"}/o/oauth2/v2/auth` : `${microsoft(client.tenant)}/authorize`;
  return `${adresse}?${params}`;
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
export function anmeldefehler(anbieter: Postfachanbieter, { error, error_description }: z.output<typeof fehlerSchema>): MailError {
  const name = ANBIETER_NAME[anbieter];
  if (/AADSTS(90094|90099|65001|50105)\b/.test(error_description) || error === "consent_required" || error === "admin_policy_enforced")
    return new MailError(
      `Deine Organisation erlaubt diese App bei ${name} noch nicht. Ein Administrator muss ihr dort zustimmen, danach verbindest du das Postfach noch einmal.`,
    );
  if (error === "access_denied") return new MailError(`Die Anmeldung bei ${name} wurde abgebrochen oder das Senden nicht erlaubt.`);
  if (/AADSTS7000222\b/.test(error_description))
    return new MailError("Der Clientschlüssel ist abgelaufen. Lege bei Microsoft einen neuen an und trag ihn ein.");
  if (error === "invalid_client" || error === "unauthorized_client")
    return new MailError(`${name} nimmt Client-ID und Clientschlüssel nicht an. Prüfe beide, auch auf Leerzeichen und abgeschnittene Zeichen.`);
  const grund = [error, error_description.split(/[\r\n]/)[0]!.slice(0, 200)].filter(Boolean).join(": ");
  return new MailError(`Die Anmeldung bei ${name} ist fehlgeschlagen${grund ? ` (${grund})` : ""}.`);
}

async function token(anbieter: Postfachanbieter, client: Postfachclient, params: Record<string, string>) {
  const name = ANBIETER_NAME[anbieter];
  const response = await fetch(tokenAdresse(anbieter, client.tenant), {
    method: "POST",
    body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, ...params }),
    // Clientschlüssel und Token gehen nur an den Anbieter
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new MailError(`${name} ist gerade nicht erreichbar. Bitte später erneut versuchen.`);
  });
  const daten: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fehler = fehlerSchema.safeParse(daten).data ?? { error: "", error_description: "" };
    if (params.grant_type === "refresh_token" && fehler.error === "invalid_grant") throw new ZugriffEntzogen();
    throw anmeldefehler(anbieter, fehler);
  }
  const antwort = antwortSchema.safeParse(daten);
  if (!antwort.success) throw new MailError(`Die Antwort von ${name} ist nicht lesbar. Bitte später erneut versuchen.`);
  return antwort.data;
}

export const erneuereToken = (anbieter: Postfachanbieter, client: Postfachclient, refreshToken: string) =>
  token(anbieter, client, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    ...(anbieter === "microsoft" ? { scope: `offline_access ${SENDERECHT.microsoft}` } : {}),
  });

const idTokenSchema = z.object({
  email: z.string().optional(),
  preferred_username: z.string().optional(),
  sub: z.string().optional(),
  tid: z.string().optional(),
  oid: z.string().optional(),
});

/**
 * Adresse und unveränderliche Kennung des Kontos. Bei Microsoft ist `email` frei änderbar und kann ein fremdes Postfach nennen, der
 * Anmeldename nicht; dort bestimmen Verzeichnis und Objekt (`tid`, `oid`) das Konto, bei Google `sub`.
 */
function kontoAus(anbieter: Postfachanbieter, idToken: string | undefined): { address: string; accountId: string } | null {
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

/** Code gegen Tokens; liefert das Postfach nur, wenn der Zugriff dauerhaft ist und das Senden erlaubt wurde */
export async function tauscheCode(anbieter: Postfachanbieter, client: Postfachclient, anfrage: { code: string; verifier: string; redirectUrl: string }) {
  const name = ANBIETER_NAME[anbieter];
  const { refresh_token, scope, id_token } = await token(anbieter, client, {
    grant_type: "authorization_code",
    code: anfrage.code,
    code_verifier: anfrage.verifier,
    redirect_uri: anfrage.redirectUrl,
  });
  // Bei Google lässt sich das Häkchen zum Senden einzeln abwählen
  if (!(scope ?? "").split(" ").some((recht) => recht === SENDERECHT[anbieter] || (anbieter === "microsoft" && recht === "Mail.Send")))
    throw new MailError(`Das Senden ist bei ${name} nicht erlaubt worden. Verbinde noch einmal und lass das Häkchen beim Senden gesetzt.`);
  if (!refresh_token) throw new MailError(`${name} hat keinen dauerhaften Zugriff gegeben. Bitte noch einmal verbinden.`);
  const konto = kontoAus(anbieter, id_token);
  if (!konto) throw new MailError(`${name} hat keine E-Mail-Adresse zum Konto genannt. Hat das Konto ein Postfach?`);
  return { refreshToken: refresh_token, ...konto };
}

/** Den Zugriff bei Google auch dort beenden; Microsoft bietet das Apps nicht an. Scheitert es, ist er hier trotzdem weg */
export async function widerrufe(anbieter: Postfachanbieter, refreshToken: string): Promise<boolean> {
  if (anbieter !== "google") return false;
  const adresse = `${google() ?? "https://oauth2.googleapis.com"}/revoke`;
  const response = await fetch(adresse, {
    method: "POST",
    body: new URLSearchParams({ token: refreshToken }),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  return response?.ok ?? false;
}

/** Warum der Anbieter die Adresse dieser Instanz nicht als Weiterleitung annimmt; null = passt */
export function adressProblem(anbieter: Postfachanbieter, redirectUrl: string): string | null {
  const { protocol, hostname } = new URL(redirectUrl);
  if (hostname === "localhost") return null;
  if (protocol !== "https:") return `${ANBIETER_NAME[anbieter]} leitet nur zu Adressen mit https:// oder zu http://localhost weiter.`;
  const oeffentlich = /\.[a-z]{2,}$/.test(hostname) && !/\.(local|localdomain|lan|home|internal|intern|box|arpa|test|example|invalid)$/.test(hostname);
  return anbieter === "google" && !oeffentlich ? "Google leitet nur zu öffentlichen Domains weiter, nicht zu IP-Adressen oder Namen im Heimnetz." : null;
}
