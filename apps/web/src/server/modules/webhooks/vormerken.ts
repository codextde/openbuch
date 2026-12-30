import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import type { WebhookEreignis } from "./arten.ts";
import { darfLesen, eingeschaltet, zustellbar } from "./zustellbar.ts";

export interface Ereignis {
  type: WebhookEreignis;
  objectId: string;
  occurredAt: Date;
}

/** PostgreSQL nimmt höchstens 65.535 Parameter je Anweisung; eine Zustellung braucht fünf */
const JE_ANWEISUNG = 5_000;

/**
 * Legt je Ereignis und Webhook, der es abonniert hat und gerade etwas bekommt, eine Zustellung an. Webhooks und Verantwortliche
 * liest es einmal für alle, egal wie viele Ereignisse es sind. Was ein Token betrifft, erfahren die Webhooks aus den
 * Einstellungen und die dieses Tokens, nicht die der anderen. Gibt die Zahl der Zustellungen je Ereignis zurück.
 */
export async function vormerken(tx: Tx, ereignisse: readonly Ereignis[]): Promise<number[]> {
  if (ereignisse.length === 0) return [];
  const w = schema.webhooks;
  const arten = [...new Set(ereignisse.map(({ type }) => type))];
  const webhooks = await tx
    .select({
      id: w.id,
      events: w.events,
      tokenId: w.tokenId,
      scopes: schema.mcpTokens.scopes,
      an: sql<boolean>`(${eingeschaltet()})`,
      offen: sql<boolean>`(${await zustellbar(tx)})`,
    })
    .from(w)
    .leftJoin(schema.mcpTokens, eq(schema.mcpTokens.id, w.tokenId))
    .where(sql`${w.events} && ${sql.param(arten)}::text[]`)
    // Ein gleichzeitig gelöschter Webhook fällt heraus, statt die Aktion am Fremdschlüssel scheitern zu lassen
    .for("key share", { of: w });
  const bekommt = ({ events, tokenId, scopes, an, offen }: (typeof webhooks)[number], { type, objectId }: Ereignis) => {
    const eigenes = tokenId === objectId;
    if (!events.includes(type) || (type.startsWith("token.") && tokenId !== null && !eigenes)) return false;
    return (offen && (tokenId === null || darfLesen(scopes ?? [], type))) || (type === "token.widerrufen" && an && eigenes);
  };
  const jeEreignis = ereignisse.map((ereignis) => {
    const eventId = randomUUID();
    return webhooks.filter((webhook) => bekommt(webhook, ereignis)).map(({ id }) => ({ webhookId: id, eventId, ...ereignis }));
  });
  const zeilen = jeEreignis.flat();
  const teile = Array.from({ length: Math.ceil(zeilen.length / JE_ANWEISUNG) }, (_, i) => zeilen.slice(i * JE_ANWEISUNG, (i + 1) * JE_ANWEISUNG));
  for (const teil of teile) await tx.insert(schema.webhookDeliveries).values(teil);
  return jeEreignis.map(({ length }) => length);
}
