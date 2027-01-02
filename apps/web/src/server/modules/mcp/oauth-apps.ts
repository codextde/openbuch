import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ALLE_QUELLEN } from "../../../lib/token-quelle.ts";
import { WIRKT_SOFORT } from "../../../lib/token-gueltigkeit.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { appErneuerungen } from "../../db/openbuch/app.ts";
import { UserError } from "../../errors.ts";
import { requireTokenOwner, tokenEvent } from "../../token-responsibility.ts";
import { externalDocumentSources } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { webhooksEinengen } from "../webhooks/index.ts";
import { hashSecret, OAuthError } from "./oauth-clients.ts";
import { appRedirectUri } from "./oauth-redirect.ts";
import { brauchtQuelle, TOKEN_SCOPE_LABELS, TOKEN_SCOPES, type TokenScope } from "./rechte.ts";

/*
 * Apps anderer Anbieter per OAuth an der REST-API: Der Inhaber trägt eine App ein (Client-ID und Secret) oder erlaubt, dass
 * Apps sich selbst anmelden. Beim Verbinden nennt die App in `scope` die Rechte, die sie braucht; die Zustimmungsseite zeigt
 * sie einzeln, und nur die angehakten bekommt sie. Will sie später mehr, fragt dieselbe Seite wieder.
 */

/** Rechte, die eine App verlangen kann: alle der REST-API; das Adressbuch geht nur mit einem selbst angelegten Token */
export const APP_RECHTE: readonly TokenScope[] = TOKEN_SCOPES.filter((scope) => !scope.startsWith("haben:") && scope !== "adressbuch:lesen");
/** Verlangen OAuth-Bibliotheken von sich aus; ein Refresh-Token gibt es hier immer */
const OHNE_WIRKUNG = new Set(["offline_access"]);

/**
 * Die in `scope` verlangten Rechte der REST-API; null, wenn ein KI-Assistent fragt: Er nennt ein Recht „haben:…“ oder keins,
 * und der Inhaber wählt frei (OAUTH_EXTRA_SCOPES). Ein unbekanntes Recht ist ein Fehler, damit die App ihren Tippfehler sieht.
 */
export function verlangteRechte(scope: string | undefined): TokenScope[] | null {
  const genannt = (scope ?? "").split(/\s+/).filter((name) => name !== "" && !OHNE_WIRKUNG.has(name));
  const rechte = APP_RECHTE.filter((recht) => genannt.includes(recht));
  if (rechte.length === 0 || genannt.some((name) => name.startsWith("haben:"))) return null;
  const fremd = genannt.filter((name) => !rechte.some((recht) => recht === name));
  if (fremd.length > 0) throw new OAuthError("invalid_scope", `Unbekanntes Recht: ${fremd.join(", ").slice(0, 200)}`);
  return rechte;
}

/** Was der Inhaber auf der Zustimmungsseite angehakt hat */
export const appFreigabeSchema = z.object({
  scopes: z.array(z.enum(TOKEN_SCOPES)).max(TOKEN_SCOPES.length),
  finalizeSource: z.string().trim().max(50).nullable().default(null),
  finalizeUnpaid: z.boolean().default(false),
});
export type AppFreigabe = z.infer<typeof appFreigabeSchema>;

export interface Erteilt {
  scopes: TokenScope[];
  finalizeSource: string | null;
  finalizeUnpaid: boolean;
}

/** Die erteilten Rechte: nie mehr, als die App verlangt hat, und Rechte der Quelle nur mit einer Quelle */
export async function erteilteRechte(verlangt: readonly TokenScope[], freigabe: AppFreigabe | undefined): Promise<Erteilt> {
  const scopes = verlangt.filter((scope) => freigabe?.scopes.includes(scope));
  if (!freigabe || scopes.length === 0) throw new UserError("Bitte mindestens ein Recht wählen.");
  if (!brauchtQuelle(scopes)) return { scopes, finalizeSource: null, finalizeUnpaid: false };
  const quelle = freigabe.finalizeSource;
  if (!quelle) throw new UserError("Bitte die Quelle wählen, für deren Rechnungen die Rechte gelten.");
  if (quelle !== ALLE_QUELLEN && !(await externalDocumentSources()).includes(quelle))
    throw new UserError(`Aus der Quelle „${quelle}“ gibt es noch keine Rechnungen oder Lieferscheine.`);
  return { scopes, finalizeSource: quelle, finalizeUnpaid: scopes.includes("rechnungen:festschreiben") && freigabe.finalizeUnpaid };
}

const t = schema.mcpTokens;
const c = schema.mcpOauthClients;

/** Gültige Verbindung dieser App; eine App hat höchstens eine */
const verbindung = (clientId: string, now: Date) => and(eq(t.oauthClientId, clientId), isNull(t.revokedAt), isNull(t.disabledAt), gt(t.expiresAt, now));

/** Für die Zustimmungsseite: jedes verlangte Recht mit Beschreibung, ob es neu ist und ob es ohne Klick in OpenBuch wirkt */
export async function appAnfrage(client: { id: string; vonHand: boolean }, verlangt: readonly TokenScope[], now = new Date()) {
  const [bisher] = await db.select({ scopes: t.scopes }).from(t).where(verbindung(client.id, now)).orderBy(desc(t.createdAt)).limit(1);
  return {
    vonHand: client.vonHand,
    verbunden: bisher !== undefined,
    quellen: brauchtQuelle([...verlangt]) ? await externalDocumentSources() : [],
    rechte: verlangt.map((scope) => ({
      scope,
      text: TOKEN_SCOPE_LABELS[scope].replace(/^API: /, ""),
      sofort: WIRKT_SOFORT.includes(scope),
      neu: bisher !== undefined && !bisher.scopes.includes(scope),
    })),
  };
}

type TokenSpalten = Pick<typeof t.$inferInsert, "tokenHash" | "accessExpiresAt" | "refreshHash" | "expiresAt">;

/**
 * Speichert die Verbindung einer App und gibt ihre ID zurück. Ist sie schon verbunden, bekommt dieselbe Zeile neue Tokens und Rechte: Webhooks und
 * Änderungsprotokoll hängen an ihr, und die alten Tokens gelten sofort nicht mehr. Webhooks behalten nur, was die neuen
 * Rechte noch lesen.
 */
export async function verbindeApp(
  tx: Tx,
  client: { id: string; name: string },
  userId: string,
  erteilt: Erteilt,
  spalten: TokenSpalten,
  now: Date,
): Promise<string> {
  // Dasselbe Ereignis wie beim Anlegen eines Tokens (createMcpToken)
  const unbezahlt = async (id: string) => {
    if (erteilt.finalizeUnpaid) await tokenEvent(tx, userId, "api", id, "unbezahlt-freigegeben", userId);
  };
  const [bisher] = await tx.select({ id: t.id, responsibleId: t.responsibleId }).from(t).where(verbindung(client.id, now)).for("update").limit(1);
  if (bisher) {
    await tx
      .update(t)
      .set({ ...erteilt, ...spalten, responsibleId: userId })
      .where(eq(t.id, bisher.id));
    await tx.delete(schema.mcpUsedRefreshTokens).where(eq(schema.mcpUsedRefreshTokens.tokenId, bisher.id));
    await tokenEvent(tx, userId, "api", bisher.id, "neu verbunden", userId, bisher.responsibleId);
    await webhooksEinengen(tx, bisher.id, erteilt.scopes);
    await unbezahlt(bisher.id);
    return bisher.id;
  }
  const [created] = await tx
    .insert(t)
    .values({ name: client.name, oauthClientId: client.id, createdBy: userId, responsibleId: userId, prefix: "OAuth", createdAt: now, ...erteilt, ...spalten })
    .returning({ id: t.id });
  await tokenEvent(tx, userId, "api", created!.id, "verbunden", userId);
  await unbezahlt(created!.id);
  return created!.id;
}

/* ---------- Apps in den Einstellungen ---------- */

export const appSchema = z.object({
  name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(80),
  redirectUri: z
    .string()
    .trim()
    .max(500)
    .refine(appRedirectUri, "Die Rücksprungadresse muss mit https:// beginnen; http:// geht nur auf diesem Rechner (localhost)."),
});

/** Trägt eine App ein; das Client-Secret gibt es nur in dieser Antwort */
export async function createOAuthApp(actor: string, input: z.infer<typeof appSchema>): Promise<{ clientId: string; secret: string }> {
  const { name, redirectUri } = appSchema.parse(input);
  const clientId = randomBytes(16).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [app] = await tx
      .insert(c)
      .values({ clientId, secretHash: hashSecret(secret), name, redirectUris: [redirectUri], vonHand: true })
      .returning({ id: c.id });
    await tokenEvent(tx, actor, "api", app!.id, "App eingetragen", actor);
  });
  return { clientId, secret };
}

/** Eingetragene Apps und ob sich Apps selbst anmelden dürfen */
export async function listOAuthApps(now = new Date()) {
  const verbunden = sql<boolean>`exists (select 1 from mcp_tokens v
    where v.oauth_client_id = mcp_oauth_clients.id and v.revoked_at is null and v.expires_at > ${now.toISOString()}::timestamptz)`;
  const [apps, firma] = await Promise.all([
    db
      .select({ id: c.id, clientId: c.clientId, name: c.name, redirectUris: c.redirectUris, createdAt: c.createdAt, verbunden })
      .from(c)
      .where(and(c.vonHand, sql`cardinality(${c.redirectUris}) > 0`))
      .orderBy(desc(c.createdAt)),
    loadCompany(),
  ]);
  return { apps, selbstAnmelden: firma.appsSelbstAnmelden };
}

/** Entfernt eine App und trennt sie sofort. Mit früheren Verbindungen bleibt die Zeile für das Protokoll, ohne Rücksprungadresse */
export async function deleteOAuthApp(actor: string, id: string, now = new Date()): Promise<void> {
  await withActor(actor, async (tx) => {
    const offen = await tx
      .update(t)
      .set({ revokedAt: now })
      .where(and(eq(t.oauthClientId, id), isNull(t.revokedAt)))
      .returning({ id: t.id, responsibleId: t.responsibleId });
    for (const token of offen) await tokenEvent(tx, actor, "api", token.id, "widerrufen", token.responsibleId);
    const [benutzt] = await tx.select({ id: t.id }).from(t).where(eq(t.oauthClientId, id)).limit(1);
    const [weg] = benutzt
      ? await tx
          .update(c)
          .set({ redirectUris: [], secretHash: hashSecret(randomBytes(32).toString("base64url")) })
          .where(and(eq(c.id, id), c.vonHand))
          .returning({ id: c.id })
      : await tx
          .delete(c)
          .where(and(eq(c.id, id), c.vonHand))
          .returning({ id: c.id });
    if (weg) await tokenEvent(tx, actor, "api", id, "App entfernt", actor);
  });
}

export async function setAppsSelbstAnmelden(actor: string, erlaubt: boolean): Promise<void> {
  await withActor(actor, (tx) => tx.update(schema.company).set({ appsSelbstAnmelden: erlaubt, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/** Die App trennt sich selbst (RFC 7009): Access- oder Refresh-Token beendet die ganze Verbindung, ein unbekanntes ist kein Fehler */
export async function trenneApp(client: { id: string }, token: string, now: Date): Promise<void> {
  const hash = hashSecret(token);
  const actor = "system:oauth";
  await withActor(actor, async (tx) => {
    // Ging die letzte Antwort verloren, hat die OpenBuch-App nur das vorige Refresh-Token
    const vorher = tx.select({ id: appErneuerungen.tokenId }).from(appErneuerungen).where(eq(appErneuerungen.vorherHash, hash));
    const vorgelegt = or(eq(t.tokenHash, hash), eq(t.refreshHash, hash), inArray(t.id, vorher));
    const [weg] = await tx
      .update(t)
      .set({ revokedAt: now })
      .where(and(eq(t.oauthClientId, client.id), isNotNull(t.refreshHash), isNull(t.revokedAt), vorgelegt))
      .returning({ id: t.id, responsibleId: t.responsibleId });
    if (weg) await tokenEvent(tx, actor, "api", weg.id, "widerrufen (von der App getrennt)", weg.responsibleId);
  });
}
