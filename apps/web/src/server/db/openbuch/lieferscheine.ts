import { eq, getTableColumns, inArray } from "drizzle-orm";
import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import type { Db, Tx } from "../index.ts";

/** Angebot eines Lieferscheins, der ohne Auftragsbestätigung aus ihm entstanden ist; `id` ist die des Lieferscheins */
export const lieferscheinAngebote = pgTable("openbuch_delivery_note_quotes", {
  id: uuid("id").primaryKey(),
  quoteId: uuid("quote_id").notNull(),
});

/** Einleitung, eigener Titel und Markenprofil eines Lieferscheinentwurfs; festgeschrieben stehen sie im Dokument */
const entwuerfe = pgTable("delivery_note_drafts", {
  id: uuid("id").primaryKey(),
  intro: text("intro").notNull(),
  title: text("title"),
  /** Nur ohne vorausgehenden Beleg, sonst gilt dessen Profil; null = Standardprofil */
  letterheadProfileId: uuid("letterhead_profile_id"),
});

export type Lieferscheinangaben = Omit<typeof entwuerfe.$inferSelect, "id">;

const OHNE_ANGABEN: Lieferscheinangaben = { intro: "", title: null, letterheadProfileId: null };

/** Angaben je Entwurf, dazu das Angebot, aus dem er ohne Auftragsbestätigung entstanden ist */
export async function lieferscheinangabenJe(q: Db | Tx, ids: string[]) {
  const rows = ids.length
    ? await q
        .select({ ...getTableColumns(entwuerfe), quoteId: lieferscheinAngebote.quoteId })
        .from(entwuerfe)
        .leftJoin(lieferscheinAngebote, eq(lieferscheinAngebote.id, entwuerfe.id))
        .where(inArray(entwuerfe.id, ids))
    : [];
  const je = new Map(rows.map(({ id, ...angaben }) => [id, angaben]));
  return (id: string) => je.get(id) ?? { ...OHNE_ANGABEN, quoteId: null };
}

export const lieferscheinangaben = async (q: Db | Tx, id: string) => (await lieferscheinangabenJe(q, [id]))(id);

/** Was fehlt, bleibt, wie es gespeichert ist */
export async function setzeLieferscheinangaben(tx: Tx, id: string, angaben: { [K in keyof Lieferscheinangaben]?: Lieferscheinangaben[K] | undefined }) {
  const { title, ...rest } = angaben;
  const werte = { ...rest, ...(title === undefined ? {} : { title: title || null }) };
  if (Object.values(werte).some((wert) => wert !== undefined)) await tx.update(entwuerfe).set(werte).where(eq(entwuerfe.id, id));
}

export async function angebotZumLieferschein(q: Db | Tx, id: string): Promise<string | null> {
  const [row] = await q.select({ quoteId: lieferscheinAngebote.quoteId }).from(lieferscheinAngebote).where(eq(lieferscheinAngebote.id, id));
  return row?.quoteId ?? null;
}

export async function setzeLieferscheinAngebot(tx: Tx, id: string, quoteId: string | null): Promise<void> {
  if (quoteId) await tx.insert(lieferscheinAngebote).values({ id, quoteId });
}
