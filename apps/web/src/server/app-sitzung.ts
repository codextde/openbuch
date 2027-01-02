import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { and, eq, ne } from "drizzle-orm";
import { eigenesZiel } from "../lib/weiter.ts";
import { APP_ANMELDUNG, inOpenBuchApp } from "../openbuch/app/vertrag.ts";
import { type AppVerbindung, verbindungZu } from "./app-geraete.ts";
import { auth } from "./auth.ts";
import { db, schema } from "./db/index.ts";
import { appCodes, appGeraete, appSitzungen } from "./db/openbuch/app.ts";
import { env } from "./env.ts";
import { clientIp } from "./client-ip.ts";
import { aktuelleFirma, inZentrale, pfadZu } from "./firmen/kontext.ts";
import { ssoOnly } from "./sso-policy.ts";

/*
 * Anmeldung der Web-Ansicht in der OpenBuch-App. Die App holt mit ihrem Token einen Einmalcode und öffnet damit eine Adresse; die
 * setzt den üblichen Sitzungscookie. Die Sitzung hängt am Gerät: Ist es getrennt, gilt sie bei der nächsten Anfrage nicht mehr.
 *
 * Die Sitzung zählt von Anfang an als alt. Was eine frische Anmeldung verlangt (Passkeys, Tokens, Einladungen, Senden an die Bank),
 * geht damit nie: Es überlebte sonst das Trennen.
 */

const CODE_MS = 60_000;
/** So lange gilt die letzte Bestätigung des SSO-Anbieters für die Web-Ansicht; danach meldet sich die Person neu an */
export const SSO_SITZUNG_MS = 12 * 3_600_000;
/** Wie die Sitzungen von Better Auth; es verlängert sie danach selbst */
const SITZUNG_MS = 7 * 86_400_000;

const hash = (wert: string): string => createHash("sha256").update(wert).digest("hex");
const gleich = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Eigener Pfad der App, mit oder ohne den Anfang dieser Firma, oder null. Zurück kommt er ohne den Anfang */
export function zielInFirma(wert: unknown): string | null {
  const ziel = eigenesZiel(wert);
  if (ziel === null) return null;
  const anfang = pfadZu(aktuelleFirma());
  const pfad = anfang && (ziel === anfang || ziel.startsWith(`${anfang}/`) || ziel.startsWith(`${anfang}?`)) ? ziel.slice(anfang.length) : ziel;
  if (/^\/f\/|^\/\//.test(pfad)) return null;
  return pfad.startsWith("/") ? pfad : `/${pfad}`;
}

/** Ob die Bestätigung des SSO-Anbieters noch für eine Sitzung reicht; im Standardmodus immer */
export const sitzungMoeglich = ({ bestaetigtAt }: AppVerbindung, now = new Date()): boolean =>
  !ssoOnly() || (bestaetigtAt !== null && bestaetigtAt.getTime() > now.getTime() - SSO_SITZUNG_MS);

/** Neuer Code für ein Gerät; ein früherer, noch nicht benutzter gilt danach nicht mehr */
export async function neuerCode(geraetId: string, ziel: string, now = new Date()): Promise<{ code: string; gueltigBis: Date }> {
  const geheimnis = randomBytes(32).toString("base64url");
  const werte = { codeHash: hash(geheimnis), ziel, ablaufAt: new Date(now.getTime() + CODE_MS) };
  await inZentrale(() =>
    db
      .insert(appCodes)
      .values({ geraetId, ...werte })
      .onConflictDoUpdate({ target: appCodes.geraetId, set: werte }),
  );
  return { code: `${geraetId}.${geheimnis}`, gueltigBis: werte.ablaufAt };
}

/** Löst einen Code ein. Auch ein falsches Geheimnis verbraucht ihn: Raten hat so genau einen Versuch */
async function loeseEin(code: string, now: Date): Promise<{ geraetId: string; ziel: string } | null> {
  const teile = /^([0-9a-f-]{36})\.([\w-]{43})$/.exec(code);
  if (!teile) return null;
  const [, geraetId, geheimnis] = teile;
  const [offen] = await inZentrale(() => db.delete(appCodes).where(eq(appCodes.geraetId, geraetId!)).returning());
  if (!offen || !gleich(offen.codeHash, hash(geheimnis!)) || offen.ablaufAt <= now) return null;
  return { geraetId: geraetId!, ziel: offen.ziel };
}

/** So alt, dass sie nirgends als frisch zählt, auch nicht bei Better Auth */
const NIE_FRISCH = new Date(0);

/** Immer eine neue Sitzung mit neuem Token, nie eine mitgebrachte; die vorige Web-Ansicht dieses Geräts endet. null, wenn es gerade getrennt wurde */
async function neueSitzung(verbindung: AppVerbindung, request: Request, now: Date): Promise<string | null> {
  const { id: geraetId, person, stark, bestaetigtAt } = verbindung;
  const id = randomBytes(24).toString("base64url");
  const token = randomBytes(32).toString("base64url");
  const sso = bestaetigtAt && {
    oidcIssuer: env().OIDC_ISSUER!,
    ssoRole: person.role,
    ssoCheckedAt: bestaetigtAt,
    ssoExpiresAt: new Date(bestaetigtAt.getTime() + SSO_SITZUNG_MS),
  };
  const neu = await inZentrale(() =>
    db.transaction(async (tx) => {
      // Reihenfolge wie beim Sperren, Ändern und Abmelden der Person: erst sie, dann ihre Geräte. Andersherum hielten sich beide gegenseitig auf
      await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, person.id)).for("key share");
      const [geraet] = await tx.select({ id: appGeraete.id }).from(appGeraete).where(eq(appGeraete.id, geraetId)).for("key share");
      if (!geraet) return null;
      await tx.insert(schema.session).values({
        ...sso,
        id,
        token,
        userId: person.id,
        createdAt: NIE_FRISCH,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SITZUNG_MS),
        loginMethod: APP_ANMELDUNG,
        twoFactorVerified: stark,
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 500),
      });
      await tx.update(appSitzungen).set({ geraetId }).where(eq(appSitzungen.id, id));
      return token;
    }),
  );
  // Erst danach und für sich: Wer gerade alle Sitzungen beendet, hält die vorige fest und wartet auf das Gerät
  if (neu) await inZentrale(() => db.delete(appSitzungen).where(and(eq(appSitzungen.geraetId, geraetId), ne(appSitzungen.id, id))));
  return neu;
}

/** Sitzungscookie, wie Better Auth ihn setzt und liest: signiert, mit dessen Namen und Eigenschaften */
async function sitzungsCookie(token: string): Promise<string> {
  const { authCookies, secret } = await inZentrale(() => auth().$context);
  const { name, attributes } = authCookies.sessionToken;
  const wert = encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
  const secure = attributes.secure ? "; Secure" : "";
  return `${name}=${wert}; Path=${attributes.path ?? "/"}; Max-Age=${SITZUNG_MS / 1000}; HttpOnly; SameSite=Lax${secure}`;
}

const text = (status: number, inhalt: string): Response =>
  new Response(inhalt, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/**
 * GET /api/app/oeffnen. Nur in der App: Ein Browser, dem jemand so einen Link unterschiebt, wäre sonst unbemerkt im Konto des anderen
 * angemeldet, und einer mit App-Sperre käme an ihr vorbei. Die Kennung der App beweist nichts, sie hält nur fremde Browser ab.
 */
export async function oeffnen(request: Request, now = new Date()): Promise<Response> {
  const seite = request.headers.get("sec-fetch-site");
  if (!inOpenBuchApp(request.headers.get("user-agent")) || (seite !== null && seite !== "none")) return text(403, "Diese Adresse öffnet nur die OpenBuch-App.");
  if (/(?:^|;\s*)openbuch_sperre_/.test(request.headers.get("cookie") ?? ""))
    return text(403, "Dieser Browser hat eine App-Sperre. Melde dich dort selbst an.");
  const eingeloest = await loeseEin(new URL(request.url).searchParams.get("code") ?? "", now);
  const verbindung = eingeloest && (await verbindungZu(eingeloest.geraetId, now));
  const token = verbindung && sitzungMoeglich(verbindung, now) ? await neueSitzung(verbindung, request, now) : null;
  if (!eingeloest || !token) return text(401, "Der Link gilt nicht mehr. Öffne die Seite in der App noch einmal.");
  const cookie = await sitzungsCookie(token);
  return new Response(null, {
    status: 303,
    headers: { Location: pfadZu(aktuelleFirma()) + eingeloest.ziel, "Set-Cookie": cookie, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

/** Zur Sitzung der Web-Ansicht: die Verbindung, solange sie in dieser Firma gilt */
export async function verbindungDerSitzung(sitzungId: string, now = new Date()): Promise<AppVerbindung | null> {
  const [zeile] = await inZentrale(() => db.select({ geraetId: appSitzungen.geraetId }).from(appSitzungen).where(eq(appSitzungen.id, sitzungId)));
  return zeile?.geraetId ? verbindungZu(zeile.geraetId, now) : null;
}
