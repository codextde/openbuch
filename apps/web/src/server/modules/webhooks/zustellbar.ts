import { sql } from "drizzle-orm";
import { schluesselMit } from "../../../lib/token-rechte.ts";
import type { Tx } from "../../db/index.ts";
import { env } from "../../env.ts";
import { currentTokenOwners } from "../../token-responsibility.ts";
import { EREIGNIS_ARTEN, WEBHOOK_EREIGNISSE, type WebhookEreignis } from "./arten.ts";

/* Wann ein Webhook etwas bekommt: gefragt beim Vormerken, beim Übernehmen und vor jedem Senden */

export const WEBHOOK_ACTOR = "system:webhooks";

/** Adresse dieser Haben-Instanz ohne Schrägstrich am Ende */
export const habenUrl = () => env().BETTER_AUTH_URL.replace(/\/$/, "");

export const eingeschaltet = () => sql`webhooks.enabled and webhooks.haben_url = ${habenUrl()}
  and exists (select 1 from company c where c.id = 1 and c.mcp_enabled)`;

/** Dass sein Token widerrufen ist, erfährt der Webhook des Tokens noch, danach nichts mehr */
export const eigenerWiderruf = (objectId: string) => sql`(${eingeschaltet()} and webhooks.token_id = ${objectId})`;

/** Je Ereignisart die Rechte, mit denen ein Token ihr Objekt lesen darf */
const LESERECHTE = Object.fromEntries(EREIGNIS_ARTEN.map((art) => [art, schluesselMit(WEBHOOK_EREIGNISSE[art].recht)]));
export const darfLesen = (scopes: readonly string[], art: WebhookEreignis) => LESERECHTE[art]!.some((recht) => scopes.includes(recht));

/**
 * Wann ein Webhook Zustellungen bekommt; geprüft beim Vormerken, beim Übernehmen und vor jedem Senden, denn zwischen
 * Vormerken und Senden kann der Zugang für die API ausgehen, das Token ungültig werden oder der Webhook pausieren (auch
 * durch 410 im selben Lauf). Ein über die API angelegter Webhook gilt nur, solange die API sein Token annimmt: dieselben
 * Bedingungen wie authenticateMcp in mcp/tokens.ts, auch der aktuelle Verantwortliche. Bei einer App per OAuth zählt die
 * Verbindung, nicht ihr Access-Token: Das gilt nur eine Stunde, und die App erneuert es erst, wenn sie selbst etwas will.
 * Mit `art` (Spalte oder Wert) muss das Token das Objekt des Ereignisses auch jetzt noch lesen dürfen.
 */
export async function zustellbar(q: Pick<Tx, "select">, art?: ReturnType<typeof sql>) {
  const inhaber = [...(await currentTokenOwners(q))];
  const liest = art ? sql`and t.scopes && array(select jsonb_array_elements_text(${JSON.stringify(LESERECHTE)}::text::jsonb -> ${art}))` : sql``;
  return sql`${eingeschaltet()}
  and (webhooks.token_id is null or exists (
    select 1 from mcp_tokens t where t.id = webhooks.token_id and t.revoked_at is null and t.disabled_at is null
      and t.expires_at > now() and (t.access_expires_at is null or t.access_expires_at > now() or t.refresh_hash is not null)
      and t.responsible_id = any(${sql.param(inhaber)}::text[]) ${liest}))`;
}
