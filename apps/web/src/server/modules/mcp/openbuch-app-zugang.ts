import { and, eq, exists, gt, isNull, not, sql } from "drizzle-orm";
import type { AppRecht } from "../../../openbuch/app/vertrag.ts";
import { APP_CLIENT, appErlaubt, appRechte, type AppVerbindung, verbindungZu } from "../../app-geraete.ts";
import { db, schema } from "../../db/index.ts";
import { appErneuerungen as erneuerungen } from "../../db/openbuch/app.ts";

/*
 * Tokens der OpenBuch-App. Sie stehen wie jede Verbindung per OAuth in mcp_tokens, gelten aber auch ohne den Hauptschalter der API und
 * für jede Rolle: Was sie dürfen, folgt bei jeder Anfrage aus den Rechten der Person (app-geraete.ts).
 */

const t = schema.mcpTokens;

/** Alles außer den Tokens der App; die Geräte haben ihre eigene Liste und wechseln nie die Person */
export const ohneAppTokens = () => sql`${t.oauthClientId} is distinct from ${APP_CLIENT.id}::uuid`;

export interface AppZugang {
  id: string;
  geraet: string;
  /** Leer, wenn der Inhaber die App ausgeschaltet hat */
  rechte: AppRecht[];
  /** null, wenn der Inhaber die App ausgeschaltet hat: Die Verbindung bleibt, gilt aber gerade nicht */
  verbindung: AppVerbindung | null;
}

/** Zugang zu einem Access-Token der App, oder null: kein Token der App, abgelaufen, getrennt oder die Person darf nicht mehr */
export async function appZugang(tokenHash: string, now: Date): Promise<AppZugang | null> {
  const [token] = await db
    .select({ id: t.id, geraet: t.name, scopes: t.scopes })
    .from(t)
    .where(
      and(
        eq(t.tokenHash, tokenHash),
        eq(t.oauthClientId, APP_CLIENT.id),
        isNull(t.revokedAt),
        isNull(t.disabledAt),
        gt(t.expiresAt, now),
        gt(t.accessExpiresAt, now),
      ),
    );
  if (!token) return null;
  const { id, geraet, scopes } = token;
  if (!(await appErlaubt())) return { id, geraet, rechte: [], verbindung: null };
  const verbindung = await verbindungZu(id, now);
  if (!verbindung) return null;
  await db.update(t).set({ lastUsedAt: now }).where(eq(t.id, id));
  const nochDasselbe = db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.id, id), eq(t.tokenHash, tokenHash)));
  await db
    .update(erneuerungen)
    .set({ benutzt: true })
    .where(and(eq(erneuerungen.tokenId, id), not(erneuerungen.benutzt), exists(nochDasselbe)));
  return { id, geraet, rechte: appRechte(verbindung.person, scopes), verbindung };
}
