import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { uploadBelege, uploadLinks as t } from "../../../db/openbuch/api.ts";
import { env } from "../../../env.ts";
import { UserError } from "../../../errors.ts";
import { currentTokenOwners } from "../../../token-responsibility.ts";
import { documentFileProblem, uploadDocument } from "../../belege/index.ts";
import { mcpEnabled, tokenActor } from "../../mcp/index.ts";
import { inBackground } from "../documents.ts";

/*
 * Links, über die der Nutzer Belege ohne Anmeldung hochlädt, etwa vom Handy aus dem Gespräch mit dem KI-Assistenten. Ein Link
 * gilt eine halbe Stunde und nur, solange sein API-Token gilt. Er nimmt wenige Dateien an und zeigt nichts aus der
 * Buchhaltung. Sein Token folgt aus der ID und dem Geheimnis dieser Installation; in der Datenbank steht es nicht.
 */

const GILT_MINUTEN = 30;

const siegel = (id: string) => {
  const schluessel = createHmac("sha256", env().BETTER_AUTH_SECRET).update("openbuch-upload-link").digest();
  return createHmac("sha256", schluessel).update(id).digest();
};
const idBytes = (id: string) => Buffer.from(id.replaceAll("-", ""), "hex");

export const uploadToken = (id: string) => Buffer.concat([idBytes(id), siegel(id)]).toString("base64url");

/** ID aus einem echten Token, sonst null; fragt die Datenbank noch nicht */
export function linkId(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{64}$/.test(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  const id = bytes
    .subarray(0, 16)
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return timingSafeEqual(bytes.subarray(16), siegel(id)) ? id : null;
}

/** Neuer Link; dieselbe Kennung liefert den vorhandenen, auch wenn er abgelaufen ist */
export async function uploadLinkAnlegen(actor: string, tokenId: string, kennung: string, dateien: number) {
  return withActor(actor, async (tx) => {
    const [neu] = await tx
      .insert(t)
      .values({ tokenId, kennung, dateien, expiresAt: sql`now() + make_interval(mins => ${GILT_MINUTEN})` })
      .onConflictDoNothing()
      .returning();
    const [link] = neu
      ? [neu]
      : await tx
          .select()
          .from(t)
          .where(and(eq(t.tokenId, tokenId), eq(t.kennung, kennung)));
    return { ...link!, neu: Boolean(neu) };
  });
}

/** Was über den Link schon ankam, für den Assistenten */
export function uploadBelegeVon(linkId: string) {
  const d = schema.documents;
  return db
    .select({ id: d.id, dateiname: d.filename, lieferant: d.supplierName, auslesung: d.extractionStatus })
    .from(uploadBelege)
    .innerJoin(d, eq(d.id, uploadBelege.documentId))
    .where(eq(uploadBelege.linkId, linkId))
    .orderBy(asc(uploadBelege.createdAt));
}

/** Gültiger Link mit freiem Platz und wer ihn angelegt hat; das API-Token muss noch gelten wie in authenticateMcp (mcp/tokens.ts) */
async function gueltigerLink(id: string) {
  const token = schema.mcpTokens;
  const [link] = await db
    .select({ id: t.id, frei: sql<number>`${t.dateien} - ${t.verbraucht}`.mapWith(Number), bis: t.expiresAt, token })
    .from(t)
    .innerJoin(token, eq(token.id, t.tokenId))
    .where(and(eq(t.id, id), gt(t.expiresAt, sql`now()`), gt(token.expiresAt, sql`now()`), isNull(token.revokedAt), isNull(token.disabledAt)));
  if (!link?.token.responsibleId || !link.token.scopes.includes("haben:belege")) return null;
  if (!(await mcpEnabled()) || !(await currentTokenOwners(db)).has(link.token.responsibleId)) return null;
  return link;
}

export async function uploadLinkStand(id: string): Promise<{ frei: number; bis: string } | null> {
  const link = await gueltigerLink(id);
  return link ? { frei: link.frei, bis: link.bis.toISOString() } : null;
}

export const LINK_UNGUELTIG = "Dieser Link gilt nicht mehr. Lass dir vom Assistenten einen neuen geben.";
export class UploadLinkUngueltigError extends UserError {}

/** Legt eine Datei als Beleg „Zu prüfen“ ab; der Platz ist vorher vergeben, damit gleichzeitige Uploads die Grenze halten */
export async function ueberLinkHochladen(id: string, datei: { bytes: Uint8Array; filename: string }): Promise<{ frei: number }> {
  const link = await gueltigerLink(id);
  if (!link) throw new UploadLinkUngueltigError(LINK_UNGUELTIG);
  const problem = documentFileProblem(datei, true);
  if (problem) throw new UserError(problem.message);
  const actor = tokenActor({ tokenId: link.token.id, clientName: link.token.name });
  const platz = (um: 1 | -1) =>
    withActor(actor, (tx) =>
      tx
        .update(t)
        .set({ verbraucht: sql`${t.verbraucht} + ${um}` })
        .where(and(eq(t.id, link.id), um === 1 ? lt(t.verbraucht, t.dateien) : undefined))
        .returning({ frei: sql<number>`${t.dateien} - ${t.verbraucht}`.mapWith(Number) }),
    );
  const [stand] = await platz(1);
  if (!stand) throw new UserError("Über diesen Link sind schon alle Dateien angekommen.");
  try {
    const { id: documentId } = await uploadDocument(actor, datei, { background: inBackground });
    await db.insert(uploadBelege).values({ linkId: link.id, documentId }).onConflictDoNothing();
  } catch (error) {
    await platz(-1);
    throw error;
  }
  return stand;
}
