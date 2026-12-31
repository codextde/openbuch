import { namePart, type Seller } from "@haben/dokumente";
import { eq, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { type Lieferscheinangaben, lieferscheinangaben, lieferscheinangabenJe, setzeLieferscheinangaben } from "../../../db/openbuch/lieferscheine.ts";
import { uebernommenesMarkenprofil } from "../beleg-markenprofil.ts";
import { lieferscheinprofil } from "../delivery-notes-free.ts";

/* Titel, Einleitung und Markenprofil eines Lieferscheins (db/openbuch/lieferscheine.ts), dazu der Bezug einer Korrektur */

type DraftRow = typeof schema.deliveryNoteDrafts.$inferSelect;
/** Aus der Vorschau; was fehlt, gilt wie gespeichert */
export type Kopfangaben = { [K in keyof Lieferscheinangaben]?: Lieferscheinangaben[K] | undefined };

/** Nummer, Datum und Titel eines Lieferscheins für den Bezug „Korrektur zu …“; null ohne id */
async function korrekturbezug(q: Db | Tx, id: string | null | undefined) {
  if (!id) return null;
  const finals = schema.deliveryNotes;
  const [row] = await q
    .select({ number: finals.number, date: finals.issueDate, title: sql<string | null>`${finals.document} ->> 'title'` })
    .from(finals)
    .where(eq(finals.id, id));
  return row ? { number: row.number, date: row.date, ...(row.title ? { title: row.title } : {}) } : null;
}

/** Kopf für das Dokument des Entwurfs; das Markenprofil zählt nur ohne vorausgehenden Beleg */
export async function lieferscheinkopf(q: Db | Tx, draft: Pick<DraftRow, "id" | "replacesId"> & Kopfangaben) {
  const replaces = await korrekturbezug(q, draft.replacesId);
  const gespeichert = await lieferscheinangaben(q, draft.id);
  const intro = draft.intro ?? gespeichert.intro;
  const title = draft.title === undefined ? gespeichert.title : draft.title;
  return {
    kopf: { ...(replaces ? { replaces } : {}), ...(title ? { title } : {}), ...(intro.trim() ? { intro } : {}) },
    letterheadProfileId: draft.letterheadProfileId === undefined ? gespeichert.letterheadProfileId : draft.letterheadProfileId,
  };
}

/** Kopf eines Entwurfs zur Auftragsbestätigung: das Markenprofil ist ihres */
export async function kopfAusBestaetigung(tx: Tx, id: string, kopf: Pick<Kopfangaben, "intro" | "title">, seller: Seller): Promise<void> {
  const letterheadProfileId = (await uebernommenesMarkenprofil(tx, { letterheadProfileId: null, seller })) ?? null;
  await setzeLieferscheinangaben(tx, id, { ...kopf, letterheadProfileId });
}

/** Markenprofil beim Speichern eines freien Entwurfs; undefined = es kommt aus Rechnung oder Angebot und bleibt */
export async function neuesLieferscheinprofil(tx: Tx, draft: DraftRow, gewaehlt: string | null | undefined, contactId: string | null) {
  const { quoteId, letterheadProfileId } = await lieferscheinangaben(tx, draft.id);
  if (draft.invoiceId || quoteId) return undefined;
  return lieferscheinprofil(tx, gewaehlt, contactId, { letterheadProfileId, contactId: draft.contactId });
}

type Entwurfsangaben = Awaited<ReturnType<typeof lieferscheinangaben>>;
type MitKopfangaben<N> = N extends { status: "draft" } ? N & Entwurfsangaben : N & { quoteId: null };

/** Gelesene Lieferscheine; ein Entwurf bekommt dazu seine gespeicherten Kopfangaben und sein Angebot */
export async function mitKopfangaben<N extends { id: string; status: string }>(notes: N[]) {
  const entwuerfe = notes.filter((note) => note.status === "draft");
  const angaben = await lieferscheinangabenJe(
    db,
    entwuerfe.map((note) => note.id),
  );
  return notes.map((note) => ({ ...note, ...(note.status === "draft" ? angaben(note.id) : { quoteId: null }) }) as MitKopfangaben<N>);
}

/** Anfang des Dateinamens eines festgeschriebenen Lieferscheins, ohne Betrieb: „Lieferschein-LS-2026-001“, mit eigenem Titel dieser */
export const deliveryNoteStem = (note: { number: string; language: string; title?: string | null }) =>
  `${note.title ? namePart(note.title) : note.language === "en" ? "Delivery-note" : "Lieferschein"}-${note.number}`;
