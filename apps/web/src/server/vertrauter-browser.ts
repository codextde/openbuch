import { randomBytes } from "node:crypto";
import type { GenericEndpointContext } from "better-auth";
import { and, eq, gt, sql } from "drizzle-orm";
import { geraetName } from "../openbuch/zugang/geraet.ts";
import { VERTRAUEN_HEADER, VERTRAUEN_TAGE } from "../openbuch/zugang/vertrauen.ts";
import { invitationHash as hash } from "./anmeldung.ts";
import type { Db, Tx } from "./db/index.ts";
import { appGeraete } from "./db/openbuch/app.ts";
import { openbuchVertrauteBrowser as browser } from "./db/openbuch/konto.ts";
import { env } from "./env.ts";

/*
 * „Diesem Browser vertrauen“: Nach Passwort und Authenticator-Code merkt sich der Browser 30 oder 90 Tage ein Geheimnis, das
 * bei der nächsten Anmeldung mit Passwort den Code ersetzt. Das `trustDevice` von Better Auth bleibt gesperrt: Es kennt
 * keine Liste, und die Sitzung gälte dort als ohne zweiten Faktor. Ein neues Passwort, ein geänderter zweiter Faktor, eine
 * andere Anmeldeadresse und das Sperren beenden das Vertrauen.
 */

/** Je Konto ein eigener Cookie, sonst verdrängten sich zwei Personen am selben Rechner */
const cookieName = (userId: string) => `openbuch_vertraut_${hash(userId).slice(0, 12)}`;

function cookieWert(headers: Headers | null | undefined, name: string): string | undefined {
  const paare = headers?.get("cookie")?.split(";") ?? [];
  return paare
    .map((paar) => paar.trim())
    .find((paar) => paar.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

const gueltig = (userId: string, token: string) => and(eq(browser.userId, userId), eq(browser.tokenHash, hash(token)), gt(browser.ablaufAt, sql`now()`));

/** Ob der Browser der Anfrage für dieses Konto vertraut ist; vermerkt die Benutzung */
export async function istVertraut(q: Db | Tx, headers: Headers | null | undefined, userId: string): Promise<boolean> {
  const token = cookieWert(headers, cookieName(userId));
  if (!token) return false;
  const rows = await q.update(browser).set({ zuletztAt: sql`now()` }).where(gueltig(userId, token)).returning({ id: browser.id });
  return rows.length > 0;
}

/** Kennung des vertrauten Eintrags dieses Browsers, für die Liste */
export async function dieserBrowser(q: Db | Tx, headers: Headers, userId: string): Promise<string | null> {
  const token = cookieWert(headers, cookieName(userId));
  if (!token) return null;
  const [row] = await q.select({ id: browser.id }).from(browser).where(gueltig(userId, token));
  return row?.id ?? null;
}

/** Legt nach dem zweiten Schritt den Eintrag an, wenn die Anmeldung darum bittet, und setzt den Cookie in die Antwort */
export async function vertraueAufWunsch(tx: Tx, userId: string, request: Request, response: Response): Promise<void> {
  const tage = VERTRAUEN_TAGE.find((wert) => String(wert) === request.headers.get(VERTRAUEN_HEADER));
  if (!tage) return;
  const token = randomBytes(32).toString("base64url");
  await tx.insert(browser).values({
    userId,
    tokenHash: hash(token),
    geraet: geraetName(request.headers.get("user-agent")),
    ablaufAt: new Date(Date.now() + tage * 86_400_000),
  });
  const secure = env().BETTER_AUTH_URL.startsWith("https:") ? "; Secure" : "";
  response.headers.append("set-cookie", `${cookieName(userId)}=${token}; Path=/; Max-Age=${tage * 86_400}; HttpOnly; SameSite=Lax${secure}`);
}

/** Der Code entfällt in keinem Browser mehr, und kein Gerät mit der OpenBuch-App bleibt verbunden. Ruft jede Stelle auf, die alle Sitzungen einer Person beendet, nach deren Löschen */
export async function vertrauenBeenden(tx: Tx, userId: string): Promise<void> {
  await tx.delete(browser).where(eq(browser.userId, userId));
  await tx.delete(appGeraete).where(eq(appGeraete.userId, userId));
}

/**
 * Hook nach der Anmeldung mit Passwort, vor dem des Plugins twoFactor (better-auth 1.7.20, api/to-auth-endpoints: `hooks.after`
 * läuft vor denen der Plugins): Hat die Sitzung den zweiten Faktor über den vertrauten Browser schon (auth-session.ts), fragt
 * das Plugin nicht noch einmal.
 */
export function zweitenSchrittUeberspringen(ctx: GenericEndpointContext): void {
  const neu = ctx.path === "/sign-in/email" ? ctx.context.newSession : null;
  if (!neu || !(neu.session as { twoFactorVerified?: boolean }).twoFactorVerified) return;
  ctx.context.setNewSession({ session: neu.session, user: { ...neu.user, twoFactorEnabled: false } });
}
