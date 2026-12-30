import { sql } from "drizzle-orm";
import type { Tx } from "../../db/index.ts";
import type { WebhookEreignis } from "./arten.ts";
import { vormerken } from "./vormerken.ts";
import { anstossen } from "./zustellen.ts";

/*
 * Ereignisse der Webhooks (#3186). Eine Aktion meldet ihr Ereignis mit `melden` in ihrer eigenen Transaktion: Für jeden
 * aktiven Webhook, der die Art abonniert hat, entsteht eine Zustellung (Outbox). Rollt die Aktion zurück, verschwindet
 * auch die Zustellung; gesendet wird erst nach dem Commit (zustellen.ts).
 */

// let: letzter vergebener Zeitpunkt dieses Prozesses
let zuletzt = 0;

/**
 * Merkt das Ereignis für alle zustellbaren Webhooks vor, die es abonniert haben; ohne Abonnenten schreibt es nichts. Gibt die
 * Zahl der Zustellungen zurück.
 */
export async function melden(tx: Tx, type: WebhookEreignis, objectId: string): Promise<number> {
  const { zustellungen } = await meldenAlle(tx, type, [objectId]);
  return zustellungen;
}

/** Wie melden für viele Objekte auf einmal, mit denselben wenigen Abfragen wie für eines */
export async function meldenAlle(tx: Tx, type: WebhookEreignis, objectIds: readonly string[]): Promise<{ gemeldet: number; zustellungen: number }> {
  if (objectIds.length === 0) return { gemeldet: 0, zustellungen: 0 };
  // Erst die Hash-Kette, dann die Webhooks, wie beim Löschen; sonst verklemmt sich eine Aktion, die vor ihrer ersten protokollierten Zeile meldet
  await tx.execute(sql`select haben_lock_audit_chain()`);
  const je = await vormerken(
    tx,
    objectIds.map((objectId) => {
      // Streng steigend: Ereignisse aus derselben Millisekunde behalten so ihre Reihenfolge beim Zustellen
      zuletzt = Math.max(Date.now(), zuletzt + 1);
      return { type, objectId, occurredAt: new Date(zuletzt) };
    }),
  );
  const zustellungen = je.reduce((summe, n) => summe + n, 0);
  // Nach dem Commit der Aktion zustellen; endet die Transaktion später, holt der Takt des Zustellers die Zeilen
  if (zustellungen > 0) anstossen();
  return { gemeldet: je.filter((n) => n > 0).length, zustellungen };
}
