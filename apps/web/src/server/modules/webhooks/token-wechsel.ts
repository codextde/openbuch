import { eq, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { WEBHOOK_EREIGNISSE, type WebhookEreignis } from "./arten.ts";
import { darfLesen } from "./zustellbar.ts";

/* Webhooks eines Tokens, wenn sich seine Rechte ändern oder ein anderes es ablöst */

const w = schema.webhooks;

/**
 * Nach dem neuen Verbinden einer App: Ereignisse, die sie nicht mehr lesen darf, fallen aus ihren Webhooks, und ein Webhook ohne
 * Ereignis oder ohne das Recht webhooks:verwalten ganz. Ins eigene Netz sendet er nur noch mit webhooks:intern.
 */
export async function webhooksEinengen(tx: Tx, tokenId: string, scopes: readonly string[]): Promise<void> {
  // Erst die Hash-Kette, dann die Webhooks, wie beim Löschen (einstellungen.ts)
  await tx.execute(sql`select haben_lock_audit_chain()`);
  for (const { id, events, eigenesNetz } of await tx.select().from(w).where(eq(w.tokenId, tokenId)).for("update")) {
    const bleibt = scopes.includes("webhooks:verwalten") ? events.filter((art) => art in WEBHOOK_EREIGNISSE && darfLesen(scopes, art as WebhookEreignis)) : [];
    const netz = eigenesNetz && scopes.includes("webhooks:intern");
    if (bleibt.length === 0) await tx.delete(w).where(eq(w.id, id));
    else if (bleibt.length < events.length || netz !== eigenesNetz)
      await tx.update(w).set({ events: bleibt, eigenesNetz: netz, updatedAt: new Date() }).where(eq(w.id, id));
  }
}

/** Webhooks samt offener Zustellungen gehören danach dem anderen Token */
export async function webhooksUebergeben(tx: Tx, von: string, an: string): Promise<void> {
  await tx.execute(sql`select haben_lock_audit_chain()`);
  await tx.update(w).set({ tokenId: an, updatedAt: new Date() }).where(eq(w.tokenId, von));
}
