import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { APP_CLIENT_ID, APP_CLIENT_ZEILE, APP_RECHTE, APP_REDIRECT, type AppRecht } from "../openbuch/app/vertrag.ts";
import { isRolle, type Rolle } from "../lib/rollen.ts";
import { withActor } from "./db/actor.ts";
import { db, schema, type Db, type Tx } from "./db/index.ts";
import { appEinstellung, appGeraete as geraete, appSitzungen } from "./db/openbuch/app.ts";
import { env } from "./env.ts";
import { wennErreichbar, GESTOERT } from "./firmen/erreichbar.ts";
import { aktuelleFirma, alleFirmen, type Firma, inZentrale, mehrereFirmen } from "./firmen/kontext.ts";
import { hatRecht, type KontoRechte, siehtBereich } from "./rechte/konto.ts";
import { rechteDerSitzung } from "./rechte/sitzung.ts";
import { ssoOnly } from "./sso-policy.ts";
import { lockTokenResponsibility, TOKEN_OWNER_CONFIRMATION_MS, tokenEvent } from "./token-responsibility.ts";

/*
 * Geräte mit der OpenBuch-App. Eine Verbindung besteht aus zwei Zeilen mit derselben ID: das Token in mcp_tokens der Firma und das
 * Gerät neben den Sitzungen der Person, mit mehreren Firmen in der Zentrale. Sie gilt nur, solange beide da sind, die Firma die App
 * erlaubt und die Person sich dort noch anmelden dürfte. Das prüft jede Anfrage hier (verbindungZu), für Tokens wie für Sitzungen.
 */

const t = schema.mcpTokens;

/** Der eingebaute Client; seine Zeile entsteht erst mit der ersten Verbindung, findClient kennt ihn auch ohne */
export const APP_CLIENT: typeof schema.mcpOauthClients.$inferSelect = {
  id: APP_CLIENT_ZEILE,
  clientId: APP_CLIENT_ID,
  secretHash: null,
  name: "OpenBuch-App",
  redirectUris: [APP_REDIRECT],
  createdAt: new Date(0),
  vonHand: false,
};

export const appErlaubt = async (q: Db | Tx = db): Promise<boolean> =>
  (await q.select({ erlaubt: appEinstellung.erlaubt }).from(appEinstellung))[0]?.erlaubt ?? false;

/** Ausgeschaltet bleiben die Geräte verbunden, können aber nichts mehr; ihre Sitzungen enden gleich */
export async function erlaubeApp(actor: string, erlaubt: boolean): Promise<void> {
  await withActor(actor, (tx) => tx.insert(appEinstellung).values({ id: 1, erlaubt }).onConflictDoUpdate({ target: appEinstellung.id, set: { erlaubt } }));
  if (erlaubt) return;
  const { nr } = aktuelleFirma();
  await inZentrale(() =>
    db.delete(appSitzungen).where(inArray(appSitzungen.geraetId, db.select({ id: geraete.id }).from(geraete).where(eq(geraete.firma, nr)))),
  );
}

export type AppPerson = { id: string; role: Rolle } & Pick<KontoRechte, "konto" | "rechte" | "schwach">;

/** Rolle der Person in dieser Firma, solange sie sich anmelden dürfte; im SSO-Modus mit dem Zeitpunkt der letzten Bestätigung */
async function rolleDer(userId: string, now: Date, q: Db | Tx = db): Promise<{ role: Rolle; bestaetigtAt: Date | null } | null> {
  if (!ssoOnly()) {
    const { user } = schema;
    const [zeile] = await q
      .select({ role: user.role })
      .from(user)
      .where(and(eq(user.id, userId), isNull(user.lockedAt)));
    return isRolle(zeile?.role) ? { role: zeile.role, bestaetigtAt: null } : null;
  }
  const { ssoRoles } = schema;
  const [zeile] = await q
    .select({ role: ssoRoles.role, bestaetigtAt: ssoRoles.confirmedAt })
    .from(ssoRoles)
    .where(
      and(
        eq(ssoRoles.userId, userId),
        eq(ssoRoles.issuer, env().OIDC_ISSUER!),
        gt(ssoRoles.confirmedAt, new Date(now.getTime() - TOKEN_OWNER_CONFIRMATION_MS)),
      ),
    );
  return isRolle(zeile?.role) ? { role: zeile.role, bestaetigtAt: zeile.bestaetigtAt } : null;
}

export interface AppVerbindung {
  id: string;
  geraet: string;
  /** Die Person hat sich beim Verbinden mit Passkey, zweitem Faktor oder über SSO angemeldet */
  stark: boolean;
  seit: Date;
  /** SSO-Modus: wann der Anbieter die Person zuletzt bestätigt hat, sonst null */
  bestaetigtAt: Date | null;
  person: AppPerson;
}

const MINUTE_MS = 60_000;

/** Wer Anmeldungen gerade bestätigt: der SSO-Anbieter, im Standardmodus niemand */
const anbieter = (): string | null => (ssoOnly() ? env().OIDC_ISSUER! : null);

/** Beim Start (sso-mode.ts): Nach einem Wechsel der Betriebsart lebt kein Gerät von vorher wieder auf, auch nicht nach dem Weg zurück */
export const trenneFremdeGeraete = (): Promise<unknown> =>
  withActor("system:app", (tx) => tx.delete(geraete).where(sql`${geraete.oidcIssuer} is distinct from ${anbieter()}`));

const geraetZu = (id: string) => inZentrale(async () => (await db.select().from(geraete).where(eq(geraete.id, id)))[0]);

/** Zeile in mcp_tokens, die noch gilt: weder widerrufen noch deaktiviert noch 30 Tage unbenutzt */
const gueltig = (id: string, now: Date) =>
  and(eq(t.id, id), eq(t.oauthClientId, APP_CLIENT.id), isNull(t.revokedAt), isNull(t.disabledAt), gt(t.expiresAt, now));

/** Die Verbindung mit den Rechten, die die Person gerade hat; null, wenn sie nicht mehr gilt. Vermerkt die Benutzung, höchstens jede Minute */
export async function verbindungZu(id: string, now = new Date()): Promise<AppVerbindung | null> {
  const [[token], geraet, erlaubt] = await Promise.all([
    db.select({ responsibleId: t.responsibleId }).from(t).where(gueltig(id, now)),
    geraetZu(id),
    appErlaubt(),
  ]);
  if (!token || !erlaubt) return null;
  if (!geraet || geraet.userId !== token.responsibleId || geraet.firma !== aktuelleFirma().nr || geraet.oidcIssuer !== anbieter()) {
    await beendeToken("system:app", id, now);
    return null;
  }
  const rolle = await rolleDer(geraet.userId, now);
  if (!rolle) return null;
  if (now.getTime() - geraet.zuletztAt.getTime() > MINUTE_MS) await inZentrale(() => db.update(geraete).set({ zuletztAt: now }).where(eq(geraete.id, id)));
  return {
    id,
    geraet: geraet.geraet,
    stark: geraet.stark,
    seit: geraet.verbundenAt,
    bestaetigtAt: rolle.bestaetigtAt,
    person: { id: geraet.userId, role: rolle.role, ...(await rechteDerSitzung(geraet.userId, rolle.role, geraet.stark)) },
  };
}

/**
 * Was die App für diese Person gerade darf. Gespeichert ist, was sie beim Verbinden verlangt hat; ein später entzogenes Recht wirkt
 * so bei der nächsten Anfrage, ein später erteiltes auch.
 */
export function appRechte(person: { role: Rolle } & KontoRechte, verlangt: readonly string[] = APP_RECHTE): AppRecht[] {
  const konto = person.konto ?? person.role;
  const darf: Record<AppRecht, boolean> = {
    "belege:anlegen": hatRecht(person, "belege"),
    "uebersicht:lesen": siehtBereich(person, "buchhaltung"),
    "app:sitzung": true,
    "app:mitteilungen": konto === "inhaber" || konto === "mitarbeiter",
  };
  return APP_RECHTE.filter((recht) => darf[recht] && verlangt.includes(recht));
}

export interface NeuesGeraet {
  geraet: string;
  stark: boolean;
  /** Sitzung im Browser, aus der die Person zugestimmt hat */
  sitzung: string;
}

/** Ob die Sitzung noch besteht. Beendet sie gerade jemand, wartet die Abfrage, bis das feststeht */
const sitzungBesteht = (userId: string, sitzung: string): Promise<boolean> =>
  inZentrale(() =>
    db.transaction(async (tx) => {
      const { session } = schema;
      const zeile = and(eq(session.id, sitzung), eq(session.userId, userId));
      return (await tx.select({ id: session.id }).from(session).where(zeile).for("key share")).length > 0;
    }),
  );

/**
 * Legt Token und Gerät an; null, wenn die Zustimmung nicht mehr gilt. Wer Sitzungen beendet, löscht erst sie und dann die Geräte. Ist die
 * Sitzung der Zustimmung danach noch da, findet er also auch dieses Gerät; ist sie weg, hat er es womöglich verpasst, und es endet hier.
 */
export async function verbindeGeraet(userId: string, { sitzung, ...angaben }: NeuesGeraet, token: NeuesToken, now: Date): Promise<string | null> {
  const id = await legeAn(userId, angaben, token, now);
  if (!id || (await sitzungBesteht(userId, sitzung))) return id;
  await trenneGeraet("system:app", id, now);
  return null;
}

type NeuesToken = Pick<typeof t.$inferInsert, "tokenHash" | "accessExpiresAt" | "refreshHash" | "expiresAt" | "scopes">;

/** Scheitert Token oder Gerät, entsteht keines. Unter derselben Sperre wie Sperren und Entfernen der Person */
async function legeAn(userId: string, { geraet, stark }: Omit<NeuesGeraet, "sitzung">, token: NeuesToken, now: Date): Promise<string | null> {
  await raeumeTote(userId, now);
  const id = crypto.randomUUID();
  const zeile = { id, userId, firma: aktuelleFirma().nr, geraet, stark, oidcIssuer: anbieter(), verbundenAt: now, zuletztAt: now };
  return withActor(userId, async (tx) => {
    await lockTokenResponsibility(tx, userId);
    if (!(await appErlaubt(tx)) || !(await rolleDer(userId, now, tx))) return null;
    await tx.insert(schema.mcpOauthClients).values(APP_CLIENT).onConflictDoNothing();
    await tx
      .insert(t)
      .values({ id, name: geraet, oauthClientId: APP_CLIENT.id, createdBy: userId, responsibleId: userId, prefix: "App", createdAt: now, ...token });
    await tokenEvent(tx, userId, "api", id, `App verbunden: ${geraet}`, userId);
    // In derselben Datenbank auch dieselbe Transaktion: Eine zweite wartete für immer auf das Änderungsprotokoll der ersten
    if (mehrereFirmen()) await inZentrale(() => withActor(userId, (zentral) => zentral.insert(geraete).values(zeile)));
    else await tx.insert(geraete).values(zeile);
    return id;
  });
}

async function beendeToken(actor: string, id: string, now: Date): Promise<void> {
  await withActor(actor, async (tx) => {
    const [weg] = await tx
      .update(t)
      .set({ revokedAt: now })
      .where(and(eq(t.id, id), eq(t.oauthClientId, APP_CLIENT.id), isNull(t.revokedAt)))
      .returning({ name: t.name, responsibleId: t.responsibleId });
    if (weg) await tokenEvent(tx, actor, "api", id, `App getrennt: ${weg.name}`, weg.responsibleId);
  });
}

/** Trennt ein Gerät. Ohne seine Zeile gelten Tokens, offene Codes und Sitzungen ab der nächsten Anfrage nicht mehr; danach endet auch das Token */
export async function trenneGeraet(actor: string, id: string, now = new Date()): Promise<void> {
  await inZentrale(() => withActor(actor, (tx) => tx.delete(geraete).where(eq(geraete.id, id))));
  await beendeToken(actor, id, now);
}

export interface GeraetEintrag {
  id: string;
  geraet: string;
  verbundenAt: Date;
  zuletztAt: Date;
  userId: string;
  firma: number;
}

const zeilen = (wo: { firma?: number; userId?: string }): Promise<GeraetEintrag[]> =>
  inZentrale(() =>
    db
      .select({
        id: geraete.id,
        geraet: geraete.geraet,
        verbundenAt: geraete.verbundenAt,
        zuletztAt: geraete.zuletztAt,
        userId: geraete.userId,
        firma: geraete.firma,
      })
      .from(geraete)
      .where(and(wo.firma === undefined ? undefined : eq(geraete.firma, wo.firma), wo.userId === undefined ? undefined : eq(geraete.userId, wo.userId)))
      .orderBy(desc(geraete.zuletztAt), geraete.id),
  );

/** Ids der Geräte, deren Token in dieser Firma noch gilt */
async function gueltige(ids: readonly string[], now: Date): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const offen = await db
    .select({ id: t.id })
    .from(t)
    .where(and(inArray(t.id, [...ids]), eq(t.oauthClientId, APP_CLIENT.id), isNull(t.revokedAt), isNull(t.disabledAt), gt(t.expiresAt, now)));
  return new Set(offen.map(({ id }) => id));
}

/** Geräte aller Personen in dieser Firma, zuletzt benutzte zuerst */
export async function geraeteDerFirma(now = new Date()): Promise<GeraetEintrag[]> {
  const alle = await zeilen({ firma: aktuelleFirma().nr });
  const offen = await gueltige(
    alle.map(({ id }) => id),
    now,
  );
  return alle.filter(({ id }) => offen.has(id));
}

/** Geräte einer Person in allen Firmen; die einer Firma, deren Datenbank gerade nicht antwortet, stehen trotzdem da */
export async function geraeteDerPerson(userId: string, now = new Date()): Promise<(GeraetEintrag & { firmenname: string | null })[]> {
  const alle = await zeilen({ userId });
  const je = async (firma: Firma) => {
    const hier = alle.filter(({ firma: nr }) => nr === firma.nr);
    const ids = hier.map(({ id }) => id);
    const offen = hier.length > 0 ? await wennErreichbar(firma, () => gueltige(ids, now)) : new Set<string>();
    return hier.filter(({ id }) => offen === GESTOERT || offen.has(id)).map((zeile) => ({ ...zeile, firmenname: mehrereFirmen() ? firma.name : null }));
  };
  return (await Promise.all(alleFirmen().map(je))).flat();
}

/** Abgelaufene und gesperrte Geräte einer Person; sie leben nicht wieder auf */
async function raeumeTote(userId: string, now: Date): Promise<void> {
  const hier = (await zeilen({ userId, firma: aktuelleFirma().nr })).map(({ id }) => id);
  const offen = await gueltige(hier, now);
  const tote = hier.filter((id) => !offen.has(id));
  if (tote.length > 0) await inZentrale(() => withActor("system:app", (tx) => tx.delete(geraete).where(inArray(geraete.id, tote))));
}
