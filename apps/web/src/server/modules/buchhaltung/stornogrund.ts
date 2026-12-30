import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "../../db/index.ts";
import { openbuchStornogruende } from "../../db/openbuch/protokoll.ts";

/** Grund eines Stornos, freiwillig; die Auswahl üblicher Gründe steht in openbuch/protokoll/StornoGrund.tsx */
export const stornoGrundSchema = z.string().trim().max(500, "Höchstens 500 Zeichen.").default("");

/** Hält den Grund in der Transaktion des Stornos fest; `id` ist der stornierende Datensatz */
export async function stornoGrundFesthalten(tx: Tx, art: typeof openbuchStornogruende.$inferInsert.art, id: string, grund: string): Promise<void> {
  if (!grund) return;
  await tx.insert(openbuchStornogruende).values({ id, art, grund, von: sql`coalesce(nullif(current_setting('haben.actor', true), ''), '')` });
}

/** Gründe zu mehreren Stornos, je Datensatz; ohne Grund fehlt der Eintrag */
export async function stornoGruende(ids: readonly string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: openbuchStornogruende.id, grund: openbuchStornogruende.grund })
    .from(openbuchStornogruende)
    .where(inArray(openbuchStornogruende.id, [...ids]));
  return Object.fromEntries(rows.map(({ id, grund }) => [id, grund]));
}
