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

/** Angebot eines Lieferscheins, der ohne Auftragsbestätigung aus ihm entstanden ist; `id` ist die des Lieferscheins */
export const lieferscheinAngebote = pgTable("openbuch_delivery_note_quotes", {
  id: uuid("id").primaryKey(),
  quoteId: uuid("quote_id").notNull(),
});

export async function angebotZumLieferschein(q: Db | Tx, id: string): Promise<string | null> {
  const [row] = await q.select({ quoteId: lieferscheinAngebote.quoteId }).from(lieferscheinAngebote).where(eq(lieferscheinAngebote.id, id));
  return row?.quoteId ?? null;
}

export async function setzeLieferscheinAngebot(tx: Tx, id: string, quoteId: string | null): Promise<void> {
  if (quoteId) await tx.insert(lieferscheinAngebote).values({ id, quoteId });
}
