import { addDays, germanDay, tageBis } from "@haben/core";
import { and, gt, isNull } from "drizzle-orm";
import { tokenStufen } from "../../../lib/token-gueltigkeit.ts";
import { db, schema } from "../../db/index.ts";
import type { Frist } from "./fristen.ts";

/**
 * Fristen der API-Tokens (Einstellungen › KI & API): Läuft eins ab, bleibt das Werkzeug dahinter still stehen. Sie stehen
 * unter Fristen, auf der Übersicht, im Kalender-Abo und in der Erinnerungsmail und verschwinden eine Woche nach dem Ende.
 * OAuth-Verbindungen verlängern sich mit jeder Nutzung und stehen nicht hier.
 */
export async function tokenFristen(today: string, bis: string): Promise<Frist[]> {
  const t = schema.mcpTokens;
  const rows = await db
    .select({ id: t.id, name: t.name, createdAt: t.createdAt, expiresAt: t.expiresAt })
    .from(t)
    .where(and(isNull(t.revokedAt), isNull(t.disabledAt), isNull(t.oauthClientId), gt(t.expiresAt, new Date(`${addDays(today, -7)}T00:00:00Z`))));
  return rows.flatMap(({ id, name, createdAt, expiresAt }) => {
    // Um Mitternacht des Folgetags läuft ein Token mit Datum ab; der Tag der Frist ist der letzte gültige
    const tag = germanDay(new Date(expiresAt.getTime() - 1));
    const stufen = tokenStufen(germanDay(createdAt), tag);
    // Ein kurz gültiges Token steht erst eine Woche vor dem Ende da, sonst wäre es vom ersten Tag an „bald“ fällig
    if (tag > bis || (!stufen.includes(30) && tageBis(tag, today) > 7)) return [];
    return [
      {
        id: `token-${id}-${tag}`,
        art: "zugang" as const,
        datum: tag,
        titel: `API-Token „${name}“ läuft ab`,
        detail: "Danach kommt das Werkzeug nicht mehr an OpenBuch. Unter Einstellungen › KI & API verlängerst du es.",
        status: "offen" as const,
        link: "/einstellungen?bereich=ki",
        stufen,
      },
    ];
  });
}
