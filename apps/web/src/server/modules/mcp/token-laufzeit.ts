import { datumDeutsch, germanDay } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { requireTokenOwner, tokenEvent } from "../../token-responsibility.ts";
import { webhooksUebergeben } from "../webhooks/index.ts";
import { entwuerfeUebergeben } from "./entwurf-herkunft.ts";
import { endeAus, laufzeitFelder } from "./laufzeit.ts";
import { TOKEN_SCOPES } from "./rechte.ts";
import { createMcpToken } from "./tokens.ts";

/* Wie lange ein API-Token gilt, verlängern und kopieren. Eine OAuth-Verbindung verlängert sich selbst (oauth.ts). */

const t = schema.mcpTokens;
const FEHLT = "Dieses Token gibt es nicht.";
const OAUTH = "Eine OAuth-Verbindung verlängert sich selbst, solange die App sie nutzt.";

export const verlaengernSchema = z.object({ id: z.uuid(), ...laufzeitFelder });
export const kopierenSchema = z.object({ id: z.uuid(), name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(80), ...laufzeitFelder });

/** Neues Ende für dasselbe Token: Geheimnis, Rechte und Verantwortlicher bleiben; auch ein abgelaufenes gilt danach wieder */
export async function renewMcpToken(actor: string, { id, ...laufzeit }: z.infer<typeof verlaengernSchema>, now = new Date()): Promise<Date> {
  const ende = endeAus(laufzeit, now);
  await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [token] = await tx.select().from(t).where(eq(t.id, id)).for("update");
    if (!token) throw new UserError(FEHLT);
    if (token.oauthClientId) throw new UserError(OAUTH);
    if (token.revokedAt) throw new UserError("Ein widerrufenes Token gilt nicht wieder. Lege eine Kopie an.");
    if (token.disabledAt) throw new UserError("Das Token ist deaktiviert. Übernimm es zuerst.");
    if (ende <= token.expiresAt) throw new UserError(`Das Token gilt schon bis ${datumDeutsch(germanDay(token.expiresAt))}. Wähle ein späteres Ende.`);
    await tx.update(t).set({ expiresAt: ende }).where(eq(t.id, id));
    await tokenEvent(tx, actor, "api", id, "verlängert", token.responsibleId);
  });
  return ende;
}

/**
 * Neues Token mit denselben Rechten und derselben Quelle; das alte gilt weiter bis zu seinem Ende oder Widerruf. Webhooks und
 * Entwürfe des Assistenten gehören gleich dem neuen: Mit dem alten endeten sonst die Meldungen, und seine Entwürfe könnte
 * niemand mehr ändern.
 */
export async function copyMcpToken(actor: string, { id, ...eingabe }: z.infer<typeof kopierenSchema>, now = new Date()) {
  const [token] = await db.select().from(t).where(eq(t.id, id));
  if (!token) throw new UserError(FEHLT);
  if (token.oauthClientId) throw new UserError("Eine OAuth-Verbindung lässt sich nicht kopieren. Verbinde die App neu.");
  // Ein Recht, das es nicht mehr gibt, gilt auch am alten Token nicht mehr
  const scopes = TOKEN_SCOPES.filter((scope) => token.scopes.includes(scope));
  const { finalizeSource, finalizeUnpaid } = token;
  const neu = await createMcpToken({ ...eingabe, scopes, finalizeSource, finalizeUnpaid }, now, actor, async (tx, kopie) => {
    await webhooksUebergeben(tx, id, kopie);
    await entwuerfeUebergeben(tx, id, kopie);
  });
  return { ...neu, scopes };
}
