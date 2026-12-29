import { sql, type SQL } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";

/*
 * Wann sich an einem Beleg zuletzt etwas geändert hat, das die API zeigt: am Beleg selbst, durch Zahlung, Ausbuchung oder
 * Verrechnung und durch ein Storno. Festgeschriebene Zeilen ändern sich nicht mehr, ihr Stand kommt aus den angehängten
 * Zeilen daneben; auch eine aufgehobene Zahlung hängt eine Zeile an.
 */

export type BelegArt = "rechnung" | "angebot" | "auftragsbestaetigung" | "lieferschein" | "beleg";

const zahlungen = (spalte: "invoice_id" | "document_id"): SQL => {
  const ziel = sql.raw(spalte);
  return sql`
    union all select ${ziel}, created_at from allocations where ${ziel} is not null
    union all select ${ziel}, created_at from cash_entries where ${ziel} is not null
    union all select ${ziel}, created_at from write_offs where ${ziel} is not null`;
};

const ZEITPUNKTE: Record<BelegArt, SQL> = {
  rechnung: sql`select id, greatest(updated_at, locked_at) as am from invoices
    union all select corrects_id, locked_at from invoices where corrects_id is not null and locked_at is not null
    union all select invoice_id, created_at from invoice_settlements
    union all select invoice_id, created_at from dunnings
    ${zahlungen("invoice_id")}`,
  angebot: sql`select id, greatest(updated_at, locked_at, decided_at) as am from quotes
    union all select quote_id, created_at from order_confirmations where quote_id is not null
    union all select quote_id, coalesce(locked_at, created_at) from invoices where quote_id is not null`,
  auftragsbestaetigung: sql`select id, created_at as am from order_confirmations
    union all select order_confirmation_id, created_at from delivery_notes where order_confirmation_id is not null`,
  lieferschein: sql`select id, updated_at as am from delivery_note_drafts
    union all select id, created_at from delivery_notes
    union all select replaces_id, created_at from delivery_notes where replaces_id is not null
    union all select delivery_note_id, created_at from delivery_note_cancellations`,
  beleg: sql`select id, greatest(updated_at, locked_at) as am from documents
    union all select document_id, created_at from document_cancellations
    union all select document_id, created_at from document_settlements
    ${zahlungen("document_id")}`,
};

/** Letzte Änderung je Beleg dieser Art */
export async function letzteAenderungen(art: BelegArt): Promise<Map<string, Date>> {
  const rows = await db.execute<{ id: string; am: Date | string }>(sql`select id, max(am) as am from (${ZEITPUNKTE[art]}) z group by id`);
  return new Map(rows.map((row) => [row.id, new Date(row.am)]));
}

/** Fälligkeit und Lieferant je Eingangsbeleg, die Belegliste führt sie nicht */
export async function faelligkeiten(): Promise<Map<string, { dueDate: string | null; contactId: string | null }>> {
  const { id, dueDate, supplierContactId } = schema.documents;
  const rows = await db.select({ id, dueDate, contactId: supplierContactId }).from(schema.documents);
  return new Map(rows.map((row) => [row.id, row]));
}
