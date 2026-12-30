import { and, eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { webhookStoerungen } from "../../db/openbuch/api.ts";
import { WEBHOOK_ACTOR } from "./zustellbar.ts";

/*
 * Webhooks, deren Empfänger nicht antwortet. Jede Zeitüberschreitung kostet 15 Sekunden; wer dauerhaft so antwortet, wird
 * pausiert, und der Inhaber erfährt es unter Fristen, auf der Übersicht und in der Erinnerungsmail (finanzamt/fristen-webhooks.ts).
 */

/** So viele Zeitüberschreitungen in Folge und so lange ohne eine einzige Antwort, dann pausiert OpenBuch den Webhook */
export const PAUSE_NACH = { versuche: 10, stunden: 24 } as const;

/** Zählt eine Zeitüberschreitung und pausiert nach PAUSE_NACH; gibt zurück, ob der Webhook jetzt pausiert */
export async function keineAntwort(webhookId: string): Promise<boolean> {
  const s = webhookStoerungen;
  const [stand] = await db
    .insert(s)
    .values({ webhookId })
    .onConflictDoUpdate({ target: s.webhookId, set: { anzahl: sql`${s.anzahl} + 1` } })
    .returning({ zuViele: sql<boolean>`${s.anzahl} >= ${PAUSE_NACH.versuche} and ${s.seit} <= now() - make_interval(hours => ${PAUSE_NACH.stunden})` });
  if (!stand?.zuViele) return false;
  return withActor(WEBHOOK_ACTOR, async (tx) => {
    // Hash-Kette, dann Webhook: dieselbe Reihenfolge wie deleteWebhook, sonst verklemmen sich beide
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const w = schema.webhooks;
    const pausiert = await tx
      .update(w)
      .set({ enabled: false, updatedAt: new Date() })
      .where(and(eq(w.id, webhookId), eq(w.enabled, true)))
      .returning({ id: w.id });
    if (pausiert.length > 0) await tx.update(s).set({ pausiertAt: new Date() }).where(eq(s.webhookId, webhookId));
    return pausiert.length > 0;
  });
}

/** Der Empfänger hat geantwortet, egal womit, oder der Inhaber setzt den Webhook fort */
export async function wiederErreichbar(webhookId: string): Promise<void> {
  await db.delete(webhookStoerungen).where(eq(webhookStoerungen.webhookId, webhookId));
}

/** Webhooks, die OpenBuch deshalb pausiert hat */
export async function pausierteWebhooks() {
  const { webhookId, pausiertAt } = webhookStoerungen;
  const w = schema.webhooks;
  const rows = await db
    .select({ id: webhookId, url: w.url, description: w.description, pausiertAt })
    .from(webhookStoerungen)
    .innerJoin(w, eq(w.id, webhookId))
    .where(eq(w.enabled, false));
  return rows.flatMap(({ pausiertAt: seit, ...webhook }) => (seit ? [{ ...webhook, seit }] : []));
}
