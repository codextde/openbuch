import { randomBytes } from "node:crypto";
import type { PasskeyOptions } from "@better-auth/passkey";
import { APIError, type GenericEndpointContext } from "better-auth";
import { getSessionFromCtx } from "better-auth/api";
import { and, eq, lt, ne, sql } from "drizzle-orm";
import { PASSKEY_UNGEPRUEFT } from "../lib/auth-fehler.ts";
import { APP_ANMELDUNG } from "../openbuch/app/vertrag.ts";
import { SPERRE_MINUTEN } from "../openbuch/handy/sperre.ts";
import { geraetName } from "../openbuch/zugang/geraet.ts";
import { invitationHash as hash } from "./anmeldung.ts";
import { authTransaction } from "./auth-transaction.ts";
import { withActor } from "./db/actor.ts";
import { db, schema, type Db, type Tx } from "./db/index.ts";
import { pushAbos } from "./db/openbuch/benachrichtigung.ts";
import { openbuchAppSperren as sperren } from "./db/openbuch/handy.ts";
import { wennErreichbar } from "./firmen/erreichbar.ts";
import { alleFirmen, mehrereFirmen } from "./firmen/kontext.ts";

/*
 * App-Sperre je Browser: Nach zehn Minuten ohne Bedienung gilt die Sitzung dort nicht mehr, für Seiten, Daten und Dateien
 * gleichermaßen (rollen.ts), bis sich die Person neu anmeldet, am einfachsten mit dem Passkey des Handys. Die Oberfläche legt
 * sich schon vorher darüber (openbuch/handy/AppSperre.tsx); entscheidend ist die Uhr hier. Ein Cookie kennzeichnet den Browser,
 * damit die Sperre die nächste Anmeldung übersteht. Fehlt er, bleibt die laufende Sitzung trotzdem gesperrt.
 *
 * Mit mehreren Firmen steht alles hier neben den Sitzungen in der Zentrale: Wer sperrt, sperrt den Browser für alle.
 */

/** Der Browser meldet Bedienung höchstens jede Minute; so sperrt der Server nie vor der Oberfläche */
const KULANZ_MINUTEN = 1;
/** Länger bewahrt kein Browser einen Cookie auf */
const COOKIE_TAGE = 400;

/** Je Konto ein eigener Cookie, wie beim vertrauten Browser */
const cookieName = (userId: string) => `openbuch_sperre_${hash(userId).slice(0, 12)}`;

function cookieWert(headers: Headers | null | undefined, name: string): string | undefined {
  const paare = headers?.get("cookie")?.split(";") ?? [];
  return paare
    .map((paar) => paar.trim())
    .find((paar) => paar.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/** Gehört in die Antwort, sekunden 0 löscht ihn */
interface SperrCookie {
  name: string;
  wert: string;
  sekunden: number;
}

/** `aus` ohne Sperre, sonst ob die Sitzung gerade gilt */
export async function sperrstand(sessionId: string, q: Db | Tx = db): Promise<"aus" | "offen" | "gesperrt"> {
  const [zeile] = await q
    .select({ gesperrt: sql<boolean>`${sperren.aktivAt} < now() - make_interval(mins => ${SPERRE_MINUTEN + KULANZ_MINUTEN})` })
    .from(sperren)
    .where(eq(sperren.sessionId, sessionId));
  if (!zeile) return "aus";
  return zeile.gesperrt ? "gesperrt" : "offen";
}

/** Womit man sich anmeldet und abmeldet; alles andere unter /api/auth lehnt eine gesperrte Sitzung ab */
const OHNE_SPERRE =
  /^\/api\/auth\/(?:sign-(?:in|up|out)|callback|oauth2|password-link|error|ok|get-session|passkey\/(?:generate-authenticate-options|verify-authentication)|two-factor\/verify-)/;

/**
 * Woran eine Anfrage an Better Auth scheitert: an der Sperre, oder weil die Web-Ansicht der OpenBuch-App Passwort, Passkeys und zweiten
 * Faktor nicht ändert. `sitzung` liest erst, wenn der Pfad es verlangt.
 */
export async function gesperrteAnfrage(
  pfad: string,
  sitzung: () => Promise<{ session: { id: string; loginMethod?: unknown } } | null>,
): Promise<"gesperrt" | "app" | null> {
  if (OHNE_SPERRE.test(pfad)) return null;
  const aktuell = await sitzung().catch(() => null);
  if (!aktuell) return null;
  if (aktuell.session.loginMethod === APP_ANMELDUNG) return "app";
  return (await sperrstand(aktuell.session.id)) === "gesperrt" ? "gesperrt" : null;
}

/** Bedienung melden; eine schon gesperrte Sitzung öffnet das nicht wieder */
export async function meldeBedienung(sessionId: string): Promise<void> {
  await db
    .update(sperren)
    .set({ aktivAt: sql`now()` })
    .where(and(eq(sperren.sessionId, sessionId), sql`${sperren.aktivAt} >= now() - make_interval(mins => ${SPERRE_MINUTEN + KULANZ_MINUTEN})`));
}

/** Sperrt sofort; ohne eingeschaltete Sperre geschieht nichts */
export async function sperreJetzt(sessionId: string): Promise<void> {
  await db.update(sperren).set({ aktivAt: sql`now() - interval '1 day'` }).where(eq(sperren.sessionId, sessionId));
}

/** Schaltet die Sperre in diesem Browser ein; der zurückgegebene Cookie gehört in die Antwort */
export async function schalteSperreEin(userId: string, sessionId: string, userAgent: string | null): Promise<SperrCookie> {
  const token = randomBytes(32).toString("base64url");
  await withActor(userId, async (tx) => {
    await tx.delete(sperren).where(eq(sperren.sessionId, sessionId));
    // Browser, die sich über ein Jahr nicht gemeldet haben
    await tx.delete(sperren).where(and(eq(sperren.userId, userId), lt(sperren.aktivAt, sql`now() - make_interval(days => ${COOKIE_TAGE})`)));
    await tx.insert(sperren).values({ userId, sessionId, tokenHash: hash(token), geraet: geraetName(userAgent) });
  });
  return { name: cookieName(userId), wert: token, sekunden: COOKIE_TAGE * 86_400 };
}

export async function schalteSperreAus(userId: string, sessionId: string): Promise<SperrCookie> {
  await withActor(userId, (tx) => tx.delete(sperren).where(and(eq(sperren.userId, userId), eq(sperren.sessionId, sessionId))));
  return { name: cookieName(userId), wert: "", sekunden: 0 };
}

/** Die Sperre dieses Browsers für ein Konto, auch wenn gerade niemand angemeldet ist */
async function sperreDesBrowsers(ctx: GenericEndpointContext | null | undefined, userId: string) {
  const token = cookieWert(ctx?.headers, cookieName(userId));
  if (!token) return null;
  const q = authTransaction() ?? db;
  const dieser = and(eq(sperren.userId, userId), eq(sperren.tokenHash, hash(token)));
  const [vorher] = await q.select({ sessionId: sperren.sessionId }).from(sperren).where(dieser);
  return vorher ? { q, dieser, vorher } : null;
}

type NachPruefung = NonNullable<NonNullable<PasskeyOptions["authentication"]>["afterVerification"]>;

/**
 * Ein Sicherheitsschlüssel ohne PIN bestätigt nur, dass ihn jemand berührt. Zum Anmelden reicht das weiter; wo eine App-Sperre
 * gilt, muss der Passkey Gesicht, Finger oder PIN geprüft haben, sonst öffnete sie jeder, der das Gerät samt Schlüssel hat.
 */
export const sperreVerlangtPruefung: NachPruefung = async ({ ctx, verification, clientData }) => {
  if (verification.authenticationInfo.userVerified) return;
  const q = authTransaction() ?? db;
  const [passkey] = await q.select({ userId: schema.passkey.userId }).from(schema.passkey).where(eq(schema.passkey.credentialID, clientData.id));
  if (!passkey || !(await sperreDesBrowsers(ctx, passkey.userId))) return;
  throw new APIError("UNAUTHORIZED", { code: PASSKEY_UNGEPRUEFT, message: "User verification required" });
};

/** Am Sperrbild bittet schon die Anfrage um die Prüfung; mit „preferred“ lassen manche Geräte sie weg */
export async function verlangePruefung(ctx: GenericEndpointContext) {
  // Antwort des Endpunkts; Better Auth setzt sie vor `hooks.after`, der Typ nennt sie nur in createAuthMiddleware
  const { returned: angebot } = ctx.context as { returned?: unknown };
  if (ctx.path !== "/passkey/generate-authenticate-options") return;
  if (!angebot || typeof angebot !== "object" || !("challenge" in angebot)) return;
  const sitzung = await getSessionFromCtx(ctx, { disableCookieCache: true, disableRefresh: true });
  if (!sitzung || !(await sperreDesBrowsers(ctx, sitzung.user.id))) return;
  return ctx.json({ ...angebot, userVerification: "required" });
}

/** Nach jeder Anmeldung: Der Browser behält seine Sperre für die neue Sitzung, und die gesperrte alte endet */
export async function uebernimmSperre(ctx: GenericEndpointContext | null | undefined, session: { id: string; userId: string }): Promise<void> {
  const sperre = await sperreDesBrowsers(ctx, session.userId);
  if (!sperre) return;
  const { q, dieser, vorher } = sperre;
  await q.update(sperren).set({ sessionId: session.id, aktivAt: sql`now()` }).where(dieser);
  // Mitteilungen auf dem Gerät hängen an der Sitzung; ohne die neue bekäme es nichts mehr, bis die Seite neu lädt
  if (vorher.sessionId) await mitteilungenMitnehmen(q, vorher.sessionId, session.id);
  if (vorher.sessionId) await q.delete(schema.session).where(and(eq(schema.session.id, vorher.sessionId), ne(schema.session.id, session.id)));
}

async function mitteilungenMitnehmen(q: Db | Tx, alt: string, neu: string): Promise<void> {
  if (!mehrereFirmen()) return void (await q.update(pushAbos).set({ sessionId: neu }).where(eq(pushAbos.sessionId, alt)));
  // Die Geräte stehen je Firma, die Sitzung in der Zentrale; eine Firma, die nicht antwortet, hält die Anmeldung nicht auf
  const umhaengen = () =>
    db
      .update(pushAbos)
      .set({ zentraleSitzung: neu })
      .where(eq(pushAbos.zentraleSitzung, alt))
      .then(() => undefined);
  await Promise.all(alleFirmen().map((firma) => wennErreichbar(firma, umhaengen)));
}
