import { asc, inArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { webhookEreignisse } from "../../db/openbuch/api.ts";
import { WEBHOOK_EREIGNISSE, type WebhookEreignis } from "./arten.ts";
import { type Ereignis, vormerken } from "./vormerken.ts";
import { WEBHOOK_ACTOR } from "./zustellbar.ts";

/** Je Transaktion; klein, damit eine Sammeländerung die Verbindung nicht lange hält */
const JE_STAPEL = 500;
/** Je Aufruf höchstens so viele Stapel, damit danach auch gesendet wird; den Rest nimmt der nächste Takt */
const STAPEL = 40;

const bekannt = (art: string): art is WebhookEreignis => art in WEBHOOK_EREIGNISSE;

/**
 * Macht aus den Ereignissen, die Trigger der Datenbank vorgemerkt haben, Zustellungen; läuft vor jedem Senden (zustellen.ts).
 * Vormerken und Zustellen sind getrennt, weil erst hier feststeht, welcher Webhook gerade etwas bekommt (zustellbar). Die
 * Hash-Kette sperrt es nicht: Hier schreibt nichts ins Protokoll, und eine Sammeländerung hielte sonst jedes Speichern auf.
 * Gibt die Zahl der Ereignisse mit Zustellung zurück.
 */
export async function aenderungenMelden(stapel = STAPEL, nach = 0): Promise<number> {
  const { gelesen, gemeldet, zuletzt } = await einStapel(nach);
  return gelesen < JE_STAPEL || stapel <= 1 ? gemeldet : gemeldet + (await aenderungenMelden(stapel - 1, zuletzt));
}

async function einStapel(nach: number): Promise<{ gelesen: number; gemeldet: number; zuletzt: number }> {
  const e = webhookEreignisse;
  // Der Regelfall: Es liegt nichts vor, und der Takt öffnet keine Transaktion
  if ((await db.select({ id: e.id }).from(e).limit(1)).length === 0) return { gelesen: 0, gemeldet: 0, zuletzt: nach };
  return withActor(WEBHOOK_ACTOR, async (tx) => {
    // Ein Lauf zurzeit, auch über mehrere App-Container: Sonst überholt der zweite Stapel den ersten
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.webhooks.aenderungen'))`);
    const zeilen = await tx.select().from(e).orderBy(asc(e.id)).limit(JE_STAPEL);
    if (zeilen.length === 0) return { gelesen: 0, gemeldet: 0, zuletzt: nach };
    // Streng steigend, auch über die Stapel: Zwei Ereignisse derselben Millisekunde behalten beim Zustellen ihre Reihenfolge
    const lauf = { zuletzt: nach };
    const ereignisse = zeilen.flatMap(({ art, objektId, createdAt }): Ereignis[] => {
      if (!bekannt(art)) return [];
      lauf.zuletzt = Math.max(createdAt.getTime(), lauf.zuletzt + 1);
      return [{ type: art, objectId: objektId, occurredAt: new Date(lauf.zuletzt) }];
    });
    const zustellungen = await vormerken(tx, ereignisse);
    await tx.delete(e).where(
      inArray(
        e.id,
        zeilen.map((zeile) => zeile.id),
      ),
    );
    return { gelesen: zeilen.length, gemeldet: zustellungen.filter((n) => n > 0).length, zuletzt: lauf.zuletzt };
  });
}
