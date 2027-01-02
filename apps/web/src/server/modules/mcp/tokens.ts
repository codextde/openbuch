import { currentTokenOwners, requireTokenOwner, takeoverProblem, tokenEvent } from "../../token-responsibility.ts";
import { bearerToken, createApiToken, hashApiToken } from "@speicherstadt/auth-security/api-token";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { zugangName } from "../../zugang-name.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { ALLE_QUELLEN } from "../../../lib/token-quelle.ts";
import { externalDocumentSources } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { endeAus, laufzeitFelder } from "./laufzeit.ts";
import { type AppZugang, appZugang, ohneAppTokens } from "./openbuch-app-zugang.ts";
import { brauchtQuelle, TOKEN_SCOPES, type TokenScope } from "./rechte.ts";

export { hasScope, QUELLEN_RECHTE, TOKEN_SCOPE_LABELS, TOKEN_SCOPES, type TokenScope } from "./rechte.ts";

/*
 * API-Tokens für KI-Assistenten über MCP (/api/mcp) und für die REST-API (/api/v1, #199). Lokale Clients (Claude Code,
 * Claude Desktop mit eigener Konfiguration, lokale Modelle, eigene Werkzeuge) schicken ein API-Token als Bearer-Header. Gespeichert
 * ist nur der Hash; das Token gibt es nur beim Anlegen. Eine Token-Verwaltung für beide Wege: was ein Token darf, sagen
 * allein seine Rechte (scopes), ein Schalter in den Firmendaten sperrt alle auf einmal.
 *
 * Alles hinter /api/mcp und /api/v1 kennt nur das Ergebnis von authenticateMcp (Zugang mit Rechten), nicht die Art der
 * Anmeldung: API-Token (hb_) oder Access-Token einer OAuth-Verbindung (hba_, oauth.ts). Das Adressbuch unter /api/carddav
 * (#3554) nimmt das API-Token als Passwort (authenticateBasicToken), weil Adressbuch-Apps nur Benutzer und Passwort kennen.
 */

export class McpError extends UserError {}

const TOKEN_PREFIX = "hb_";
/** Access-Tokens einer OAuth-Verbindung (oauth.ts); gelten eine Stunde */
export const OAUTH_ACCESS_PREFIX = "hba_";

export const mcpTokenInputSchema = z
  .object({
    name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(80),
    ...laufzeitFelder,
    /** Ohne Angabe wie vor der REST-API: nur der KI-Assistent liest */
    scopes: z
      .array(z.enum(TOKEN_SCOPES))
      .min(1, "Bitte mindestens ein Recht wählen.")
      .default(["haben:lesen"])
      .transform((scopes) => TOKEN_SCOPES.filter((scope) => scopes.includes(scope))),
    /** Nur mit einem Recht aus QUELLEN_RECHTE: die externe Quelle, für deren Belege es gilt */
    finalizeSource: z.string().trim().max(50).nullish(),
    /** Nur mit rechnungen:festschreiben: auch Entwürfe festschreiben, die nicht „Bereits bezahlt“ sind; ohne Angabe aus */
    finalizeUnpaid: z.boolean().default(false),
  })
  .refine((input) => !brauchtQuelle(input.scopes) || !!input.finalizeSource, {
    message: "Bitte die Quelle wählen, für deren Rechnungen die Rechte gelten.",
    path: ["finalizeSource"],
  })
  .transform(({ finalizeSource, finalizeUnpaid, ...input }) => ({
    ...input,
    finalizeSource: brauchtQuelle(input.scopes) ? finalizeSource! : null,
    finalizeUnpaid: input.scopes.includes("rechnungen:festschreiben") && finalizeUnpaid,
  }));

export interface McpAccess {
  tokenId: string;
  /** Name des Zugangs, für Protokoll und Anzeige */
  clientName: string;
  scopes: TokenScope[];
  /** Externe Quelle für die Rechte aus QUELLEN_RECHTE, sonst null */
  finalizeSource: string | null;
  /** Mit rechnungen:festschreiben: auch Entwürfe, die nicht „Bereits bezahlt“ sind */
  finalizeUnpaid: boolean;
}

/**
 * Akteur im Audit-Log für alles, was ein Token schreibt: api:<Token-ID>:<Name>. Der Name ist frei wählbar und nicht
 * eindeutig (etwa nach Widerruf und Neuanlage); die ID steht vorn und hat feste Länge, so bleibt der Akteur eindeutig, auch
 * wenn der Name einen Doppelpunkt enthält. Über sie führt das Audit-Log von token_events zu Anlage, Verantwortlichem und
 * Widerruf. Ältere Einträge mit api:<Name> bleiben, wie sie sind (Hash-Kette).
 */
export const tokenActor = (access: Pick<McpAccess, "tokenId" | "clientName">) => `api:${access.tokenId}:${access.clientName}`;

export async function mcpEnabled(): Promise<boolean> {
  return (await loadCompany()).mcpEnabled;
}

export async function setMcpEnabled(actor: string, enabled: boolean): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ mcpEnabled: enabled, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/** Legt ein Token an; den Klartext gibt es nur in dieser Antwort. `danach` läuft in derselben Transaktion */
export async function createMcpToken(
  input: z.input<typeof mcpTokenInputSchema>,
  now = new Date(),
  actor?: string,
  danach?: (tx: Tx, id: string) => Promise<void>,
): Promise<{ id: string; token: string }> {
  const { name, days, until, scopes, finalizeSource, finalizeUnpaid } = mcpTokenInputSchema.parse(input);
  if (!(await mcpEnabled())) throw new McpError("Erst den Zugang für KI-Assistenten und API einschalten.");
  if (finalizeSource && finalizeSource !== ALLE_QUELLEN && !(await externalDocumentSources()).includes(finalizeSource)) {
    throw new McpError(`Aus der Quelle „${finalizeSource}“ gibt es noch keine Rechnungen oder Lieferscheine.`);
  }
  const expiresAt = endeAus({ days, until }, now);
  const { token, hash, display } = createApiToken(TOKEN_PREFIX);
  if (!actor) throw new McpError("Der verantwortliche Inhaber fehlt.");
  const row = await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [created] = await tx
      .insert(schema.mcpTokens)
      .values({
        name,
        createdBy: actor,
        responsibleId: actor,
        tokenHash: hash,
        prefix: display,
        scopes,
        finalizeSource,
        finalizeUnpaid,
        createdAt: now,
        expiresAt,
      })
      .returning({ id: schema.mcpTokens.id });
    await tokenEvent(tx, actor, "api", created!.id, "angelegt", actor);
    // mcp_tokens hat kein Audit-Log: Dass dieses Token auch unbezahlte Entwürfe festschreibt, also ohne Klick offene
    // Rechnungen bucht, steht als eigenes Ereignis im Änderungsprotokoll. Zurückgenommen wird es nur mit dem Widerruf.
    if (finalizeUnpaid) await tokenEvent(tx, actor, "api", created!.id, "unbezahlt-freigegeben", actor);
    await danach?.(tx, created!.id);
    return created!;
  });
  return { id: row.id, token };
}

/**
 * Widerruft ein Token. mcp_tokens hat kein Audit-Log; wer wann widerrufen hat, steht deshalb wie Anlegen und Übernehmen
 * in token_events. Ein schon widerrufenes Token ändert sich nicht und bekommt kein zweites Ereignis.
 */
export async function revokeMcpToken(actor: string, id: string, now = new Date()): Promise<void> {
  await withActor(actor, async (tx) => {
    const [revoked] = await tx
      .update(schema.mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(schema.mcpTokens.id, id), isNull(schema.mcpTokens.revokedAt)))
      .returning({ responsibleId: schema.mcpTokens.responsibleId });
    if (revoked) await tokenEvent(tx, actor, "api", id, "widerrufen", revoked.responsibleId);
  });
}

/** Alle Zugänge, gültige zuerst; widerrufene und abgelaufene bleiben zur Nachvollziehbarkeit sichtbar */
export async function listMcpTokens(now = new Date(), actor?: string) {
  const owners = await currentTokenOwners(db, now);
  const rows = await db
    .select({
      id: schema.mcpTokens.id,
      name: schema.mcpTokens.name,
      prefix: schema.mcpTokens.prefix,
      scopes: schema.mcpTokens.scopes,
      finalizeSource: schema.mcpTokens.finalizeSource,
      finalizeUnpaid: schema.mcpTokens.finalizeUnpaid,
      createdAt: schema.mcpTokens.createdAt,
      expiresAt: schema.mcpTokens.expiresAt,
      lastUsedAt: schema.mcpTokens.lastUsedAt,
      revokedAt: schema.mcpTokens.revokedAt,
      createdBy: schema.mcpTokens.createdBy,
      responsibleId: schema.mcpTokens.responsibleId,
      responsibleName: zugangName(schema.mcpTokens.responsibleId),
      disabledAt: schema.mcpTokens.disabledAt,
      disabledReason: schema.mcpTokens.disabledReason,
      /** Verbindung per OAuth (Connector in claude.ai) statt selbst angelegtem Token */
      oauth: sql<boolean>`${schema.mcpTokens.oauthClientId} is not null`,
    })
    .from(schema.mcpTokens)
    .leftJoin(schema.user, eq(schema.user.id, schema.mcpTokens.responsibleId))
    .where(ohneAppTokens())
    .orderBy(desc(schema.mcpTokens.createdAt));
  return rows
    .map((row) => ({
      ...row,
      status: row.revokedAt
        ? ("widerrufen" as const)
        : row.expiresAt <= now
          ? ("abgelaufen" as const)
          : row.disabledAt
            ? ("deaktiviert" as const)
            : row.responsibleId && owners.has(row.responsibleId)
              ? ("aktiv" as const)
              : ("unbestaetigt" as const),
    }))
    .map((row) => ({
      ...row,
      canTakeOver:
        (row.status === "deaktiviert" || row.status === "unbestaetigt") &&
        !!actor &&
        owners.has(actor) &&
        !takeoverProblem(owners, actor, row.responsibleId, !!row.disabledAt),
    }))
    .sort((a, b) => Number(a.status !== "aktiv") - Number(b.status !== "aktiv"));
}

/**
 * Prüft den Bearer-Header einer Anfrage an /api/mcp oder /api/v1. Null, wenn der Zugang ausgeschaltet ist oder das Token fehlt,
 * unbekannt, abgelaufen, widerrufen oder deaktiviert ist oder keinen aktuell bestätigten Verantwortlichen hat.
 */
export async function authenticateMcp(request: Request, now = new Date()): Promise<McpAccess | null> {
  const token = bearerToken(request.headers, [TOKEN_PREFIX, OAUTH_ACCESS_PREFIX]);
  return token ? accessForToken(token, now) : null;
}

/** Dasselbe für die Schnittstelle der OpenBuch-App (modules/app) */
export async function authenticateApp(request: Request, now = new Date()): Promise<AppZugang | null> {
  const token = bearerToken(request.headers, [OAUTH_ACCESS_PREFIX]);
  return token ? appZugang(hashApiToken(token), now) : null;
}

/**
 * Prüft die Anmeldung einer Adressbuch-App (HTTP Basic, RFC 7617): Das Passwort ist ein API-Token (hb_), der Benutzername
 * zählt nicht. Access-Tokens einer OAuth-Verbindung gelten hier nicht, sie laufen nach einer Stunde ab. Nur für
 * /api/carddav; MCP und REST-API bleiben beim Bearer-Header. Null wie bei authenticateMcp.
 */
export async function authenticateBasicToken(request: Request, now = new Date()): Promise<McpAccess | null> {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  // Die Form eines Tokens ist hb_ und Base64url; alles andere fragt die Datenbank gar nicht erst
  if (!decoded.includes(":") || !/^hb_[A-Za-z0-9_-]{16,200}$/.test(password)) return null;
  return accessForToken(password, now);
}

async function accessForToken(token: string, now: Date): Promise<McpAccess | null> {
  const app = token.startsWith(OAUTH_ACCESS_PREFIX) ? await appZugang(hashApiToken(token), now) : null;
  // An der REST-API darf die OpenBuch-App nur Belege hochladen; ausgeschaltet hat sie kein Recht und bekommt so 403 statt 401
  if (app)
    return { tokenId: app.id, clientName: app.geraet, scopes: app.rechte.filter((r) => r === "belege:anlegen"), finalizeSource: null, finalizeUnpaid: false };
  if (!(await mcpEnabled())) return null;
  // Gesucht wird über den Hash; ein Vergleich in konstanter Zeit ist damit nicht nötig. Ein OAuth-Access-Token gilt
  // zusätzlich nur bis access_expires_at, ein selbst angelegtes Token hat dort nichts stehen.
  const [row] = await db
    .select({
      id: schema.mcpTokens.id,
      name: schema.mcpTokens.name,
      scopes: schema.mcpTokens.scopes,
      finalizeSource: schema.mcpTokens.finalizeSource,
      finalizeUnpaid: schema.mcpTokens.finalizeUnpaid,
      responsibleId: schema.mcpTokens.responsibleId,
    })
    .from(schema.mcpTokens)
    .where(
      and(
        eq(schema.mcpTokens.tokenHash, hashApiToken(token)),
        ohneAppTokens(),
        isNull(schema.mcpTokens.revokedAt),
        isNull(schema.mcpTokens.disabledAt),
        gt(schema.mcpTokens.expiresAt, now),
        or(isNull(schema.mcpTokens.accessExpiresAt), gt(schema.mcpTokens.accessExpiresAt, now)),
      ),
    );
  if (!row?.responsibleId || !(await currentTokenOwners(db, now)).has(row.responsibleId)) return null;
  await db.update(schema.mcpTokens).set({ lastUsedAt: now }).where(eq(schema.mcpTokens.id, row.id));
  return {
    tokenId: row.id,
    clientName: row.name,
    scopes: row.scopes.filter((s): s is TokenScope => (TOKEN_SCOPES as readonly string[]).includes(s)),
    finalizeSource: row.finalizeSource,
    finalizeUnpaid: row.finalizeUnpaid,
  };
}

/** Explizite Übernahme, ohne Änderung des Geheimnisses, der Rechte oder Frist. */
export async function reactivateMcpToken(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [token] = await tx
      .select()
      .from(schema.mcpTokens)
      .where(and(eq(schema.mcpTokens.id, id), ohneAppTokens()))
      .for("update");
    if (!token || token.revokedAt || token.expiresAt <= new Date()) throw new McpError("Nur ein deaktivierter, noch gültiger Token lässt sich übernehmen.");
    const problem = takeoverProblem(await currentTokenOwners(tx), actor, token.responsibleId, !!token.disabledAt);
    if (problem) throw new McpError(problem);
    await tx.update(schema.mcpTokens).set({ responsibleId: actor, disabledAt: null, disabledReason: null }).where(eq(schema.mcpTokens.id, id));
    await tokenEvent(tx, actor, "api", id, "reaktiviert", actor, token.responsibleId);
  });
}
