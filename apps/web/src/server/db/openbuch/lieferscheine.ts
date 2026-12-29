import { eq } from "drizzle-orm";
import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import type { Db, Tx } from "../index.ts";

/** Einleitung über den Positionen eines Lieferscheinentwurfs; festgeschrieben steht sie im Dokument */
const entwuerfe = pgTable("delivery_note_drafts", {
  id: uuid("id").primaryKey(),
  intro: text("intro").notNull(),
});

export async function lieferscheinEinleitung(q: Db | Tx, id: string): Promise<string> {
  const [row] = await q.select({ intro: entwuerfe.intro }).from(entwuerfe).where(eq(entwuerfe.id, id));
  return row?.intro ?? "";
}

/** Fehlt sie, bleibt die gespeicherte: Die REST-API kennt sie nicht */
export async function setzeLieferscheinEinleitung(tx: Tx, id: string, intro: string | undefined): Promise<void> {
  if (intro !== undefined) await tx.update(entwuerfe).set({ intro }).where(eq(entwuerfe.id, id));
}
