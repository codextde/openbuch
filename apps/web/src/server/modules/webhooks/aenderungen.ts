import { inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { webhookEreignisse } from "../../db/openbuch/api.ts";
import { WEBHOOK_EREIGNISSE, type WebhookEreignis } from "./arten.ts";
import { melden } from "./ereignisse.ts";
import { WEBHOOK_ACTOR } from "./zustellen.ts";

const JE_LAUF = 500;

const bekannt = (art: string): art is WebhookEreignis => art in WEBHOOK_EREIGNISSE;

/**
 * Macht aus den Ereignissen, die Trigger der Datenbank vorgemerkt haben, Zustellungen; läuft im Takt des Zustellers vor dem
 * Senden. Vormerken und Zustellen sind getrennt, weil erst hier feststeht, welcher Webhook gerade etwas bekommt (zustellbar).
 * Gleichzeitige Läufe mehrerer App-Container teilen sich die Zeilen. Gibt die Zahl der Ereignisse mit Zustellung zurück.
 */
export async function aenderungenMelden(): Promise<number> {
  const e = webhookEreignisse;
  // Der Regelfall: Es liegt nichts vor, und der Takt öffnet keine Transaktion
  if ((await db.select({ id: e.id }).from(e).limit(1)).length === 0) return 0;
  return withActor(WEBHOOK_ACTOR, async (tx) => {
    // Erst die Hash-Kette wie melden, sonst verklemmen sich zwei Läufe
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const zeilen = await tx.select().from(e).orderBy(e.id).limit(JE_LAUF).for("update", { skipLocked: true });
    if (zeilen.length === 0) return 0;
    await tx.delete(e).where(
      inArray(
        e.id,
        zeilen.map((zeile) => zeile.id),
      ),
    );
    // Nacheinander, streng steigend: Zwei Ereignisse derselben Millisekunde behalten beim Zustellen ihre Reihenfolge
    const lauf = { zuletzt: 0, gemeldet: 0 };
    for (const { art, objektId, createdAt } of zeilen) {
      if (!bekannt(art)) continue;
      lauf.zuletzt = Math.max(createdAt.getTime(), lauf.zuletzt + 1);
      if ((await melden(tx, art, objektId, new Date(lauf.zuletzt))) > 0) lauf.gemeldet++;
    }
    return lauf.gemeldet;
  });
}
