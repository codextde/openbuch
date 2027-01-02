import type { Db, schema, Tx } from "../../../db/index.ts";
import { ladenkasseMenue } from "../../../db/openbuch/ladenkasse.ts";

/*
 * Eine Firma von vor der Ladenkasse bekommt keinen neuen Menüpunkt (kasse_0001_ladenkasse, Abschnitt Menü). Sobald jemand die
 * Bereiche speichert, gilt seine Auswahl.
 */

type Einrichtung = typeof schema.einrichtung.$inferSelect;

/** Die Einrichtung, wie sie gilt: ohne Ladenkasse im Menü, solange die Firma nach ihr nie gefragt war */
export async function mitLadenkassenmenue(q: Db | Tx, einrichtung: Einrichtung | null): Promise<Einrichtung | null> {
  const [nieGefragt] = await q.select().from(ladenkasseMenue);
  if (!nieGefragt) return einrichtung;
  const ohne = einrichtung ?? { id: 1, ausgeblendeteBereiche: [], fragenAt: null, offen: [], updatedAt: nieGefragt.createdAt };
  return { ...ohne, ausgeblendeteBereiche: [...new Set([...ohne.ausgeblendeteBereiche, "/ladenkasse"])].sort() };
}

export const menueGefragt = (tx: Tx): Promise<unknown> => tx.delete(ladenkasseMenue);
