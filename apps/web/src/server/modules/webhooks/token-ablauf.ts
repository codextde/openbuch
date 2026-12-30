import { addDays, germanDay, tageBis } from "@haben/core";
import { and, gt, isNull, lt } from "drizzle-orm";
import { tokenStufen } from "../../../lib/token-gueltigkeit.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { tokenHinweise } from "../../db/openbuch/api.ts";
import { melden } from "./ereignisse.ts";
import { WEBHOOK_ACTOR } from "./zustellen.ts";

/**
 * Abgleich für token.laeuft_ab, stündlich: meldet jedes selbst angelegte Token 30 und 7 Tage vor seinem Ende einmal, je Ende;
 * ein verlängertes Token also später erneut. Die Erinnerung in OpenBuch und per Mail kommt aus den Fristen
 * (finanzamt/fristen-tokens.ts). Gemerkt wird auch ohne Abonnenten, damit ein neuer Webhook keine alten Fälle bekommt.
 */
export async function tokenAblaufMelden(heute: string): Promise<number> {
  const t = schema.mcpTokens;
  const now = new Date(`${heute}T00:00:00Z`);
  const bald = await db
    .select({ id: t.id, createdAt: t.createdAt, expiresAt: t.expiresAt })
    .from(t)
    .where(
      and(
        isNull(t.revokedAt),
        isNull(t.disabledAt),
        isNull(t.oauthClientId),
        gt(t.expiresAt, now),
        lt(t.expiresAt, new Date(`${addDays(heute, 32)}T00:00:00Z`)),
      ),
    );
  const faellig = bald.flatMap(({ id, createdAt, expiresAt }) => {
    const ende = germanDay(new Date(expiresAt.getTime() - 1));
    const stufe = tokenStufen(germanDay(createdAt), ende)
      .filter((s) => tageBis(ende, heute) <= s)
      .at(-1);
    return stufe === undefined ? [] : [{ tokenId: id, ende, stufe }];
  });
  if (faellig.length === 0) return 0;
  return withActor(WEBHOOK_ACTOR, async (tx) => {
    const neu = await tx.insert(tokenHinweise).values(faellig).onConflictDoNothing().returning({ tokenId: tokenHinweise.tokenId });
    // Nacheinander: alle Meldungen laufen in derselben Transaktion
    for (const { tokenId } of neu) await melden(tx, "token.laeuft_ab", tokenId);
    return neu.length;
  });
}
