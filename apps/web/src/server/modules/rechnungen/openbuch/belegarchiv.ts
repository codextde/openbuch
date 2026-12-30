import { and, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { ARCHIVART_KEYS, ARCHIVARTEN, type Archivart } from "../../../../openbuch/belegarchiv/arten.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { documentArchive as archiv } from "../../../db/openbuch/belegarchiv.ts";
import { UserError } from "../../../errors.ts";

/*
 * Archiv der Verkaufsbelege: Ein archivierter Beleg fehlt in seiner Liste, bis man sucht oder das Archiv öffnet. Sonst ändert sich
 * nichts: Offene Rechnungen bleiben unter „Offen“, in offenen Posten und im Mahnwesen. Entwürfe löscht man.
 */

const { invoices, quotes, orderConfirmations, deliveryNotes } = schema;
const SPALTE = {
  rechnung: archiv.invoiceId,
  angebot: archiv.quoteId,
  auftragsbestaetigung: archiv.orderConfirmationId,
  lieferschein: archiv.deliveryNoteId,
};
const FELD = { rechnung: "invoiceId", angebot: "quoteId", auftragsbestaetigung: "orderConfirmationId", lieferschein: "deliveryNoteId" } as const;

export const archivartSchema = z.enum(ARCHIVART_KEYS);
export const archivierenSchema = z.object({
  art: archivartSchema,
  ids: z.array(z.uuid()).min(1).max(500),
  grund: z.string().trim().max(500, "Höchstens 500 Zeichen.").default(""),
});
export const zurueckholenSchema = archivierenSchema.omit({ grund: true });

/** Nur festgeschriebene gibt es ganz; einen Entwurf löscht man */
async function festgeschriebene(q: Db | Tx, art: Archivart, ids: string[]): Promise<number> {
  const abfrage = {
    rechnung: () => q.$count(invoices, and(inArray(invoices.id, ids), eq(invoices.status, "final"))),
    angebot: () => q.$count(quotes, and(inArray(quotes.id, ids), eq(quotes.status, "final"))),
    auftragsbestaetigung: () => q.$count(orderConfirmations, inArray(orderConfirmations.id, ids)),
    lieferschein: () => q.$count(deliveryNotes, inArray(deliveryNotes.id, ids)),
  };
  return abfrage[art]();
}

/** Ein zweiter Klick ändert nichts; der erste Grund bleibt */
export async function archivieren(actor: string, raw: z.input<typeof archivierenSchema>): Promise<void> {
  const { art, grund, ...rest } = archivierenSchema.parse(raw);
  const ids = [...new Set(rest.ids)];
  await withActor(actor, async (tx) => {
    if ((await festgeschriebene(tx, art, ids)) !== ids.length)
      throw new UserError(`Archivieren lassen sich nur festgeschriebene ${ARCHIVARTEN[art].mehrzahl}. Einen Entwurf löschst du.`);
    await legeAb(tx, art, ids, grund || null);
  });
}

/** Zeilen ohne Prüfung; was schon im Archiv ist, bleibt, wie es ist */
export const legeAb = (tx: Tx, art: Archivart, ids: string[], reason: string | null) =>
  tx
    .insert(archiv)
    .values(ids.map((id) => ({ [FELD[art]]: id, reason })))
    .onConflictDoNothing();

export async function zurueckholen(actor: string, raw: z.input<typeof zurueckholenSchema>): Promise<void> {
  const { art, ids } = zurueckholenSchema.parse(raw);
  await withActor(actor, async (tx) => {
    await tx.delete(archiv).where(inArray(SPALTE[art], ids));
  });
}

export async function archivierteBelege(art: Archivart, q: Db | Tx = db): Promise<ReadonlySet<string>> {
  const spalte = SPALTE[art];
  return new Set((await q.select({ id: spalte }).from(archiv).where(isNotNull(spalte))).map((r) => r.id!));
}

/** Seit wann und warum der Beleg im Archiv ist; null = nicht archiviert */
export async function archivangabe(art: Archivart, id: string): Promise<{ am: Date; grund: string | null } | null> {
  const [row] = await db.select({ am: archiv.createdAt, grund: archiv.reason }).from(archiv).where(eq(SPALTE[art], id));
  return row ?? null;
}

const SPALTENNAME = { auftragsbestaetigung: "order_confirmation_id", lieferschein: "delivery_note_id" } as const;

/** Blick auf eine Liste: `archiv` true = nur Archivierte, false = ohne sie */
export type ArchivAuswahl = { archiv?: boolean | undefined; search?: string | undefined };

/**
 * Bedingung für die Listen, die der Server in Seiten teilt: im Archiv nur Archivierte, sonst ohne sie. Mit Suchtext alle, dann
 * findet man auch, was archiviert ist. Ohne `archiv` (REST-API) ebenfalls alle. `id` ausgeschrieben, weil Drizzle die Spalte in der
 * Unterabfrage ohne Tabelle einsetzt.
 */
export function archivBedingung(art: keyof typeof SPALTENNAME, id: SQL, { archiv: nurArchiv, search }: ArchivAuswahl): SQL | undefined {
  if (nurArchiv === undefined || (search && !nurArchiv)) return undefined;
  const vorhanden = sql`exists (select 1 from openbuch_document_archive a where a.${sql.raw(SPALTENNAME[art])} = ${id})`;
  return nurArchiv ? vorhanden : sql`not ${vorhanden}`;
}
