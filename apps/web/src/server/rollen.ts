import { schreibsperre } from "./nur-lesen.ts";
import { isAPIError } from "better-auth/api";
import { darf, type Rolle, type Zugriff } from "../lib/rollen.ts";
import { sitzungMitPasskey } from "./anmeldung.ts";
import { APP_ANMELDUNG } from "../openbuch/app/vertrag.ts";
import { verbindungDerSitzung } from "./app-sitzung.ts";
import { sperrstand } from "./app-sperre.ts";
import { auth, authContextReady } from "./auth.ts";
import { inZentrale } from "./firmen/kontext.ts";
import { kontoInFirma } from "./firmen/zugang.ts";
import { fuerRoute, type KontoRechte } from "./rechte/konto.ts";
import { rechteDerSitzung } from "./rechte/sitzung.ts";
import { effectiveRole, ssoOnly, type SessionProof } from "./sso-policy.ts";

/*
 * Rechte der Zugänge an einer Stelle. Jede Server Function und jede API-Route mit Sitzung sagt, welchen Zugriff sie
 * braucht: „inhaber“ (Vorgabe), „lesen“, „verkauf“ oder „verkauf-lesen“ (lib/rollen.ts).
 */

export { darf, type Zugriff };

export interface SessionUser extends KontoRechte {
  id: string;
  name: string;
  email: string;
  role: Rolle;
  /** Anlegen der Sitzung, also die letzte Anmeldung; für Schritte, die eine frische Anmeldung verlangen */
  signedInAt: Date;
  /** „Nur mit Passkey anmelden“ ist für dieses Konto an (#2280); im SSO-Modus immer false */
  nurPasskey: boolean;
  /** Die Sitzung wurde per Passkey eröffnet; Voraussetzung für „Nur mit Passkey anmelden“ */
  mitPasskey: boolean;
  /** Mit Passkey, zweitem Faktor oder über SSO angemeldet */
  stark?: boolean;
  /** Web-Ansicht der OpenBuch-App (app-sitzung.ts): nie eine frische Anmeldung, nur die Firma ihrer Verbindung */
  inApp?: boolean;
  /** App-Sperre in diesem Browser eingeschaltet (app-sperre.ts); eine gesperrte Sitzung kommt gar nicht erst hierher */
  appSperre?: boolean;
  /** Feste SSO-Berechtigungsfrist in Millisekunden seit Epoch; im Standardmodus null */
  ssoExpiresAt: number | null;
  /** Adressen der Firmen aus HABEN_FIRMEN, die die letzte SSO-Prüfung freigegeben hat (#3918); im Standardmodus leer */
  ssoCompanies: readonly string[];
}

async function sitzung(headers: Headers) {
  // Ein hängender Anbieter beim ersten Aufbau darf nicht jede Seite aufhalten; die Anmeldeseite meldet die Störung
  if (ssoOnly() && !(await authContextReady())) return null;
  try {
    return await inZentrale(() => auth().api.getSession({ headers }));
  } catch (error) {
    // Abgelaufene oder fremde Sitzung: der Before-Hook hat sie gelöscht, das gilt als nicht angemeldet
    if (isAPIError(error) && error.status === "UNAUTHORIZED") return null;
    throw error;
  }
}

const ausDerApp = (session: unknown): boolean => (session as { loginMethod?: unknown }).loginMethod === APP_ANMELDUNG;

/** App-Sperre dieses Browsers; sie steht neben den Sitzungen */
const sperreDer = ({ session }: { session: { id: string } }) => inZentrale(() => sperrstand(session.id));

/** Wer angemeldet ist, ohne Firma: Seiten unter /firmen und Einladungen. Was die Person wo darf, sagt nur `sessionUser` */
export async function angemeldetePerson(headers: Headers): Promise<{ id: string; name: string; email: string } | null> {
  const session = await sitzung(headers);
  const { id, name, email } = session?.user ?? {};
  if (!session || !id || name === undefined || !email || ausDerApp(session.session)) return null;
  return (await sperreDer(session)) === "gesperrt" ? null : { id, name, email };
}

/**
 * Das angemeldete Konto zur Anfrage mit seiner wirksamen Rolle, oder null ohne gültige Sitzung. Im Standardmodus ist das
 * die lokale Rolle eines ungesperrten Kontos, im SSO-Modus nur die beim letzten Callback bestätigte Rolle, solange deren
 * Frist läuft (sso-policy.ts). Navigation, Server Functions, API-Routen und Audit sehen so dieselbe Rolle.
 */
export async function sessionUser(headers: Headers): Promise<SessionUser | null> {
  const session = await sitzung(headers);
  const konto = session && (await kontoInFirma(session));
  if (!session || !konto) return null;
  const proof = session.session as SessionProof;
  const role = effectiveRole(proof, konto as { role?: unknown; lockedAt?: unknown; twoFactorEnabled?: unknown });
  if (!role) return null;
  const sperre = await sperreDer(session);
  if (sperre === "gesperrt") return null;
  const inApp = ausDerApp(session.session);
  const verbindung = inApp ? await verbindungDerSitzung(session.session.id) : null;
  if (inApp && !verbindung) return null;
  const { id, name, email } = session.user;
  const nurPasskey = !ssoOnly() && (session.user as { passwordLoginDisabledAt?: unknown }).passwordLoginDisabledAt != null;
  const mitPasskey = sitzungMitPasskey(session.session);
  const zweiterFaktor = (session.user as { twoFactorEnabled?: unknown }).twoFactorEnabled === true;
  const stark = ssoOnly() || mitPasskey || zweiterFaktor || verbindung?.stark === true;
  return {
    ...(await rechteDerSitzung(id, role, stark)),
    id,
    name,
    email,
    role,
    signedInAt: new Date(session.session.createdAt),
    nurPasskey,
    mitPasskey,
    stark,
    inApp,
    appSperre: sperre === "offen",
    ssoExpiresAt: ssoOnly() && proof.ssoExpiresAt ? new Date(proof.ssoExpiresAt).getTime() : null,
    ssoCompanies: (ssoOnly() && proof.ssoCompanies) || [],
  };
}

/** Ob die Anfrage nur an der App-Sperre dieses Browsers scheitert */
export async function sitzungGesperrt(headers: Headers): Promise<boolean> {
  if (ssoOnly() || !headers.has("cookie")) return false;
  const session = await inZentrale(() => auth().api.getSession({ headers, query: { disableRefresh: true } })).catch(() => null);
  return session !== null && (await sperreDer(session)) === "gesperrt";
}

/**
 * Das Konto zur Anfrage, wenn es angemeldet ist und `zugriff` hat; sonst die Antwort 401 bzw. 403. Routen nehmen
 * `requireUser` (nur Inhaber) oder `lesend` (lese-route.ts), nicht diese Funktion selbst.
 */
export async function pruefeZugriff(request: Request, zugriff: Zugriff): Promise<SessionUser | Response> {
  const angemeldet = await sessionUser(request.headers);
  if (!angemeldet) return new Response("Nicht angemeldet", { status: 401 });
  const user = fuerRoute(angemeldet, zugriff, request);
  if (!user) return new Response("Nur für den Inhaber", { status: 403 });
  if (request.method !== "GET" && request.method !== "HEAD") return schreibsperre() ?? user;
  return user;
}

/**
 * Für API-Routen nur des Inhabers: das Konto, wenn es angemeldet ist und Inhaber ist; sonst die Antwort 401 bzw. 403.
 * Mit `instanceof Response` prüft die Route, was zurückkam. Was auch die Steuerberatung abruft, steht in `lesend`
 * (lese-route.ts), damit es im Nur-Lesen-Rahmen läuft.
 */
export function requireUser(request: Request, zugriff: "inhaber" | "verkauf"): Promise<SessionUser | Response> {
  return pruefeZugriff(request, zugriff);
}
