import { randomUUID } from "node:crypto";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import type { WebhookEreignis } from "./arten.ts";
import { anstossen, eigenerWiderruf, zustellbar } from "./zustellen.ts";

/*
 * Ereignisse der Webhooks (#3186). Eine Aktion meldet ihr Ereignis mit `melden` in ihrer eigenen Transaktion: Für jeden
 * aktiven Webhook, der die Art abonniert hat, entsteht eine Zustellung (Outbox). Rollt die Aktion zurück, verschwindet
 * auch die Zustellung; gesendet wird erst nach dem Commit (zustellen.ts).
 */

// let: letzter vergebener Zeitpunkt dieses Prozesses
let zuletzt = 0;

/**
 * Merkt das Ereignis für alle zustellbaren Webhooks vor, die es abonniert haben; ohne Abonnenten schreibt es nichts. Gibt die
 * Zahl der Zustellungen zurück. `wann` nennt, wann es passiert ist, wenn das vor dem Aufruf war. Was ein Token betrifft,
 * erfahren die Webhooks aus den Einstellungen und die dieses Tokens, nicht die der anderen.
 */
export async function melden(tx: Tx, type: WebhookEreignis, objectId: string, wann?: Date): Promise<number> {
  const w = schema.webhooks;
  // Erst die Hash-Kette, dann die Webhooks, wie beim Löschen; sonst verklemmt sich eine Aktion, die vor ihrer ersten protokollierten Zeile meldet
  await tx.execute(sql`select haben_lock_audit_chain()`);
  const ziele = await tx
    .select({ id: w.id })
    .from(w)
    .where(
      and(
        sql`${type} = any(${w.events})`,
        or(await zustellbar(tx), type === "token.widerrufen" ? eigenerWiderruf(objectId) : undefined),
        type.startsWith("token.") ? or(isNull(w.tokenId), eq(w.tokenId, objectId)) : undefined,
      ),
    )
    // Ein gleichzeitig gelöschter Webhook fällt heraus, statt die Aktion am Fremdschlüssel scheitern zu lassen
    .for("key share", { of: w });
  if (ziele.length === 0) return 0;
  const eventId = randomUUID();
  // Streng steigend: Ereignisse aus derselben Millisekunde behalten so ihre Reihenfolge beim Zustellen
  if (!wann) zuletzt = Math.max(Date.now(), zuletzt + 1);
  const occurredAt = wann ?? new Date(zuletzt);
  await tx.insert(schema.webhookDeliveries).values(ziele.map((ziel) => ({ webhookId: ziel.id, eventId, type, objectId, occurredAt })));
  // Nach dem Commit der Aktion zustellen; endet die Transaktion später, holt der Takt des Zustellers die Zeilen
  anstossen();
  return ziele.length;
}
