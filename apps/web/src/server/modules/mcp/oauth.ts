import { createHash, randomBytes } from "node:crypto";
import { readBodyLimited } from "../../body-limit.ts";
import { APP_CLIENT_ID } from "../../../openbuch/app/vertrag.ts";
import { appErlaubt } from "../../app-geraete.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { jeFirma } from "../../firmen/kontext.ts";
import { freshLogin } from "../../frische-anmeldung.ts";
import { ohneEndSchraegstriche } from "../../pfad.ts";
import { currentTokenOwners, tokenEvent } from "../../token-responsibility.ts";
import {
  authenticateClient,
  erlaubteRedirectUri,
  findClient,
  hashSecret,
  istOpenBuchApp,
  OAuthError,
  registerClient,
  type OAuthClient,
} from "./oauth-clients.ts";
import { type AppFreigabe, type Erteilt, erteilteRechte, trenneApp, verbindeApp, verlangteRechte } from "./oauth-apps.ts";
import {
  authorizationServerMetadata,
  baseUrl,
  mcpResourceUrl,
  OAUTH_SCOPE,
  type OAuthExtraScope,
  protectedResourceMetadata,
  SCOPES_SUPPORTED,
} from "./oauth-metadaten.ts";
import { formular, parseJson } from "./oauth-body.ts";
import { limited, resetOAuthRateLimit } from "./oauth-rate-limit.ts";
import { redirectUriMatches } from "./oauth-redirect.ts";
import { deleteUsedRefreshTokens, issueTokens, refresh, revokeReused } from "./oauth-refresh.ts";
import { erneuereApp } from "./openbuch-app-erneuern.ts";
import { mcpEnabled, type TokenScope } from "./tokens.ts";

/*
 * OAuth 2.1 für /api/mcp (#96, Stufe 2), damit Haben als Connector in claude.ai läuft: Metadaten (RFC 8414, RFC 9728),
 * Registrierung (RFC 7591, oauth-clients.ts), Autorisierungscode mit PKCE S256 und Refresh-Token mit Rotation.
 *
 * Eine Verbindung ist eine Zeile in mcp_tokens mit oauth_client_id: Aufrufprotokoll, Liste in den Einstellungen, Widerruf,
 * Verantwortliche und der Hauptschalter gelten damit wie für ein selbst angelegtes Token. Jede Verbindung liest
 * („haben:lesen“); weitere Rechte (OAUTH_EXTRA_SCOPES) wählt der Inhaber einzeln auf der Zustimmungsseite. Codes leben 60 Sekunden im Speicher (ein Prozess, wie das Rate-Limit), Tokens nur als SHA-256 in der Datenbank.
 * Dieselben Wege nutzen Apps für die REST-API (oauth-apps.ts): Nennt eine Anfrage in `scope` deren Rechte, gelten nur die.
 * Ist der Zugang ausgeschaltet (ab Werk), gibt es den Weg nicht: jeder Endpunkt antwortet 404, auch die Zustimmungsseite. Die
 * OpenBuch-App hat ihren eigenen Schalter und ihre eigene Zustimmung (openbuch-app-verbinden.ts).
 */

const CODE_TTL_MS = 60_000;

/* ---------- Autorisierung ---------- */

const NOT_AVAILABLE = "Die Verbindung von KI-Assistenten ist in Haben nicht verfügbar.";
const APP_AUS = "Die OpenBuch-App ist für diese Firma nicht erlaubt. Ein Inhaber schaltet sie unter „Am Handy“ ein.";

/** Ob es den OAuth-Weg gerade gibt; ohne ihn zeigt /oauth/autorisieren „Seite nicht gefunden“ */
export const oauthAvailable = mcpEnabled;

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  state?: string;
  scope?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  resource?: string;
}

/** Ergebnis der Prüfung: Fehler ohne Rücksprung (Client oder Redirect-URI unbekannt), Fehler mit Rücksprung oder gültig */
export type AuthorizeCheck =
  | { kind: "fehler"; message: string }
  | { kind: "zurueck"; url: string }
  | {
      kind: "ok";
      client: OAuthClient;
      redirectUri: string;
      state?: string;
      codeChallenge: string;
      /** Von einer App verlangte Rechte; null beim KI-Assistenten, dort wählt der Inhaber frei */
      rechte: TokenScope[] | null;
    };

const withQuery = (uri: string, params: Record<string, string | undefined>) => {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
};

/** Fehler an den Client zurück; mit `iss` wie jede Antwort, damit er den Server erkennt, der sie gibt (RFC 9207) */
export const fehlerZurueck = (redirectUri: string, state: string | undefined, error: string, error_description: string): string =>
  withQuery(redirectUri, { error, error_description, state, iss: baseUrl() });

const sameResource = (value: string) => [mcpResourceUrl(), `${baseUrl()}/api/v1`].includes(ohneEndSchraegstriche(value));

/**
 * Prüft eine Anfrage an den Autorisierungs-Endpunkt (RFC 6749 4.1.1, OAuth 2.1). Erst wenn Client und Redirect-URI
 * (erlaubt und exakt wie registriert) stimmen, gehen weitere Fehler per Redirect an den Client zurück, sonst nur als
 * Meldung an den Nutzer.
 * Welche Rechte ein KI-Assistent in `scope` nennt, zählt nicht: Sie wählt der Inhaber, die Token-Antwort nennt die erteilten
 * (RFC 6749 3.3). Eine App muss nennen, was sie braucht (verlangteRechte).
 */
export async function checkAuthorizeRequest(params: AuthorizeParams): Promise<AuthorizeCheck> {
  const app = params.client_id === APP_CLIENT_ID;
  if (!(await (app ? appErlaubt() : mcpEnabled()))) return { kind: "fehler", message: app ? APP_AUS : NOT_AVAILABLE };
  const client = params.client_id ? await findClient(params.client_id) : undefined;
  if (!client) return { kind: "fehler", message: "Dieser Client ist in Haben nicht registriert. Bitte die Verbindung im KI-Assistenten neu einrichten." };
  const redirectUri = params.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  // Auch hier prüfen: Ein früher registrierter Client kann Adressen haben, die heute nicht mehr erlaubt sind
  const erlaubt = await erlaubteRedirectUri(client);
  if (!redirectUri || !erlaubt(redirectUri) || !client.redirectUris.some((registered) => redirectUriMatches(registered, redirectUri)))
    return { kind: "fehler", message: "Die Rücksprungadresse passt nicht zum registrierten Client." };
  const back = (error: string, description: string) => ({
    kind: "zurueck" as const,
    url: fehlerZurueck(redirectUri, params.state, error, description),
  });
  if (params.response_type !== "code") return back("unsupported_response_type", "Nur response_type=code.");
  if (!params.code_challenge || params.code_challenge_method !== "S256") return back("invalid_request", "PKCE mit S256 ist Pflicht.");
  if (!/^[\w-]{43}$/.test(params.code_challenge)) return back("invalid_request", "code_challenge ist ungültig.");
  if (params.resource && !sameResource(params.resource)) return back("invalid_target", "Unbekannte Ressource.");
  try {
    return { kind: "ok", client, redirectUri, state: params.state, codeChallenge: params.code_challenge, rechte: verlangteRechte(params.scope) };
  } catch (error) {
    if (error instanceof OAuthError) return back(error.code, error.description);
    throw error;
  }
}

interface PendingCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  userId: string;
  erteilt: Erteilt;
  app: boolean;
  /** Nur bei der OpenBuch-App: legt Gerät und Token an, statt einer Verbindung des Inhabers */
  abschluss?: (now: Date) => Promise<{ id: string; response: unknown }>;
  expiresAt: number;
  /** Gesetzt, sobald jemand den Code einlöst: die Verbindung, die daraus entsteht; null ohne */
  eingeloest?: Promise<string | null>;
}

/** Eingelöste Codes merkt sich OpenBuch so lange, damit ein zweites Einlösen auffällt */
const CODE_MERKEN_MS = 3_600_000;
/** Codes nach ihrem Hash; jeder gilt einmal und 60 Sekunden */
const codes = jeFirma(() => new Map<string, PendingCode>());

export function resetOAuthStateForTests() {
  codes.clear();
  resetOAuthRateLimit();
}

/** Der Inhaber auf der Zustimmungsseite und wann er sich angemeldet hat */
export interface ConsentOwner {
  id: string;
  signedInAt: Date;
}

/**
 * Entscheidung des Inhabers auf der Zustimmungsseite. Gibt die Adresse zurück, zu der der Browser weitergeht: mit Code bei
 * Zustimmung, mit access_denied bei Ablehnung. `extra` sind die Rechte, die er einem KI-Assistenten über das Lesen hinaus
 * gibt, `freigabe` die, die er einer App erteilt.
 */
export async function decideAuthorization(
  params: AuthorizeParams,
  owner: ConsentOwner,
  approve: boolean,
  extra: readonly OAuthExtraScope[] = [],
  now = Date.now(),
  freigabe?: AppFreigabe,
): Promise<string> {
  // Ihre Zustimmung gehört zu einer Person und einem Gerät, diese hier zur ganzen Buchhaltung
  if (params.client_id === APP_CLIENT_ID) throw new OAuthError("invalid_request", "Die OpenBuch-App verbindest du auf ihrer eigenen Seite.");
  const check = await checkAuthorizeRequest(params);
  if (check.kind === "fehler") throw new OAuthError("invalid_request", check.message);
  if (check.kind === "zurueck") return check.url;
  if (!approve) return fehlerZurueck(check.redirectUri, check.state, "access_denied", "Der Inhaber hat abgelehnt.");
  // Jemand kann in seinem eigenen claude.ai-Konto diese Adresse eintragen und dem Inhaber den Link schicken; ein Klick in einer
  // alten, offenen Sitzung würde dann das fremde Konto verbinden (#96)
  if (!freshLogin(owner.signedInAt, now)) throw new OAuthError("login_required", "Bitte für die Freigabe erneut anmelden.", 403);
  const erteilt = check.rechte
    ? await erteilteRechte(check.rechte, freigabe)
    : {
        scopes: SCOPES_SUPPORTED.filter((scope) => scope === OAUTH_SCOPE || extra.some((granted) => granted === scope)),
        finalizeSource: null,
        finalizeUnpaid: false,
      };
  return mitCode(check, { userId: owner.id, erteilt, app: check.rechte !== null }, now);
}

/** Merkt sich die Zustimmung zu einer geprüften Anfrage und gibt die Adresse mit dem Code zurück */
export function mitCode(
  check: Extract<AuthorizeCheck, { kind: "ok" }>,
  zustimmung: Pick<PendingCode, "userId" | "erteilt" | "app" | "abschluss">,
  now: number,
): string {
  for (const [key, pending] of codes) if (pending.expiresAt + (pending.eingeloest ? CODE_MERKEN_MS : 0) <= now) codes.delete(key);
  const code = randomBytes(32).toString("base64url");
  codes.set(hashSecret(code), {
    clientId: check.client.id,
    redirectUri: check.redirectUri,
    codeChallenge: check.codeChallenge,
    expiresAt: now + CODE_TTL_MS,
    ...zustimmung,
  });
  return withQuery(check.redirectUri, { code, state: check.state, iss: baseUrl() });
}

/* ---------- Token-Endpunkt ---------- */

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

async function exchangeCode(client: OAuthClient, form: URLSearchParams, now: Date) {
  const pending = codes.get(hashSecret(form.get("code") ?? ""));
  const ungueltig = new OAuthError("invalid_grant", "Code ungültig, abgelaufen oder schon benutzt.");
  if (!pending || pending.clientId !== client.id) throw ungueltig;
  if (pending.eingeloest) {
    const verbindung = await pending.eingeloest;
    if (verbindung) await revokeReused({ id: verbindung }, now, "Code");
    throw ungueltig;
  }
  // Vor dem ersten await: Ein gleichzeitiger zweiter Aufruf sieht den Code schon als eingelöst und wartet, was daraus wird
  const einloesen = verbinden(client, pending, form, now);
  pending.eingeloest = einloesen.then(
    ({ id }) => id,
    () => null,
  );
  return (await einloesen).response;
}

async function verbinden(client: OAuthClient, pending: PendingCode, form: URLSearchParams, now: Date) {
  const verifier = form.get("code_verifier") ?? "";
  if (
    pending.expiresAt <= now.getTime() ||
    (form.get("redirect_uri") ?? pending.redirectUri) !== pending.redirectUri ||
    !/^[\w.~-]{43,128}$/.test(verifier) ||
    s256(verifier) !== pending.codeChallenge
  )
    throw new OAuthError("invalid_grant", "Code ungültig, abgelaufen oder schon benutzt.");
  if (pending.abschluss) return pending.abschluss(now);
  if (!(await currentTokenOwners(db, now)).has(pending.userId)) throw new OAuthError("invalid_grant", "Die Zustimmung gilt nicht mehr.");

  const tokens = issueTokens(now, pending.erteilt.scopes);
  const id = await withActor(pending.userId, async (tx) => {
    await deleteUsedRefreshTokens(tx, now);
    if (pending.app) return verbindeApp(tx, client, pending.userId, pending.erteilt, tokens.columns, now);
    const [created] = await tx
      .insert(schema.mcpTokens)
      .values({
        name: client.name,
        oauthClientId: client.id,
        createdBy: pending.userId,
        responsibleId: pending.userId,
        prefix: "OAuth",
        scopes: pending.erteilt.scopes,
        createdAt: now,
        ...tokens.columns,
      })
      .returning({ id: schema.mcpTokens.id });
    await tokenEvent(tx, pending.userId, "api", created!.id, "verbunden", pending.userId);
    return created!.id;
  });
  return { id, response: tokens.response };
}

/* ---------- HTTP ---------- */

/** Öffentliche Endpunkte ohne Cookie: jeder Ursprung darf lesen, Browser-Clients brauchen das für Discovery und Token */
export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS_HEADERS, ...headers },
  });
}

function oauthError(error: unknown): Response {
  if (error instanceof OAuthError)
    return json({ error: error.code, error_description: error.description }, error.status, error.status === 401 ? { "WWW-Authenticate": "Basic" } : {});
  console.error(`OAuth: unerwarteter Fehler (${error instanceof Error ? error.name : "unbekannt"})`);
  return json({ error: "server_error" }, 500);
}

const notFound = () => new Response("Nicht gefunden", { status: 404, headers: { "Cache-Control": "no-store" } });

/** GET der Metadaten: „resource“ nach RFC 9728, auch unter dem Pfad der Ressource (rest „api/mcp“, „api/v1“), „server“ nach RFC 8414 */
export async function handleMetadata(kind: "resource" | "server", rest = ""): Promise<Response> {
  const pfad = rest || "api/mcp";
  if (!(await mcpEnabled()) || (pfad !== "api/mcp" && pfad !== "api/v1")) return notFound();
  return json(kind === "resource" ? protectedResourceMetadata(pfad) : authorizationServerMetadata());
}

/**
 * Register und Token sind ohne Anmeldung erreichbar; ihr Body ist klein (Client-Metadaten, ein Formular). Höchstens so viel
 * wird gelesen, auch ohne Content-Length: Sonst puffert der Server je Anfrage bis zur Grenze des Proxys.
 */
export const OAUTH_BODY_LIMIT = 64 * 1024;

async function smallBody(request: Request): Promise<string> {
  if (Number(request.headers.get("content-length") ?? 0) > OAUTH_BODY_LIMIT) throw new OAuthError("invalid_request", "Anfrage zu groß.", 413);
  const bytes = await readBodyLimited(request, OAUTH_BODY_LIMIT);
  if (!bytes) throw new OAuthError("invalid_request", "Anfrage zu groß.", 413);
  return new TextDecoder().decode(bytes);
}

/** CORS-Vorabanfrage an die öffentlichen Endpunkte */
export async function handlePreflight(): Promise<Response> {
  return (await mcpEnabled()) ? new Response(null, { status: 204, headers: CORS_HEADERS }) : notFound();
}

/** POST /api/oauth/register: 10 je Stunde und Adresse */
export async function handleRegister(request: Request): Promise<Response> {
  if (!(await mcpEnabled())) return notFound();
  try {
    if (limited(request, "register", 10, 3_600_000)) throw new OAuthError("temporarily_unavailable", "Zu viele Registrierungen.", 429);
    const body = parseJson(await smallBody(request));
    return json(await registerClient(body), 201);
  } catch (error) {
    return oauthError(error);
  }
}

/** Ob sich im Body die OpenBuch-App meldet; die Anfrage bleibt lesbar */
const vonOpenBuchApp = async (request: Request): Promise<boolean> => {
  const kopie = request.clone();
  return smallBody(kopie)
    .then((body) => formular(kopie, body).get("client_id") === APP_CLIENT_ID)
    .catch(() => false);
};

/** Token und Trennen: 30 je Minute und Adresse; Body als Formular (RFC 6749), JSON wird ebenfalls angenommen */
async function clientAnfrage(
  request: Request,
  endpoint: "token" | "revoke",
  run: (client: OAuthClient, form: URLSearchParams) => Promise<unknown>,
): Promise<Response> {
  const eingeschaltet = await mcpEnabled();
  if (!eingeschaltet && !(await vonOpenBuchApp(request))) return notFound();
  try {
    if (limited(request, endpoint, 30, 60_000)) throw new OAuthError("temporarily_unavailable", "Zu viele Anfragen.", 429);
    const form = formular(request, await smallBody(request));
    const client = await authenticateClient(request, form);
    // 403 statt 401: Die App behält ihre Verbindung, bis der Inhaber sie wieder erlaubt. Abmelden kann sie sich immer
    if (istOpenBuchApp(client) && endpoint === "token" && !(await appErlaubt())) throw new OAuthError("forbidden", APP_AUS, 403);
    if (!istOpenBuchApp(client) && !eingeschaltet) return notFound();
    return json(await run(client, form));
  } catch (error) {
    return oauthError(error);
  }
}

/** POST /api/oauth/token */
export const handleToken = (request: Request, now = new Date()) =>
  clientAnfrage(request, "token", async (client, form) => {
    const grant = form.get("grant_type");
    if (grant === "authorization_code") return exchangeCode(client, form, now);
    if (grant === "refresh_token") return istOpenBuchApp(client) ? erneuereApp(client, form, now) : refresh(client, form, now);
    throw new OAuthError("unsupported_grant_type", "Nur authorization_code und refresh_token.");
  });

/** POST /api/oauth/revoke (RFC 7009): Die App trennt sich; auch für ein unbekanntes Token ist die Antwort 200 */
export const handleRevoke = (request: Request, now = new Date()) =>
  clientAnfrage(request, "revoke", async (client, form) => {
    await trenneApp(client, form.get("token") ?? "", now);
    return {};
  });
