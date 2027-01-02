import { sql, type SQL } from "drizzle-orm";
import { db } from "../../../db/index.ts";

/*
 * Wann sich an einer Zeile der Listen zuletzt etwas geändert hat, das die API zeigt: am Beleg selbst, durch Zahlung,
 * Ausbuchung, Verrechnung oder Ratenzahlung, durch „als versendet markiert“, ein Storno und durch Belege, die daran hängen. Festgeschriebene Zeilen
 * ändern sich nicht mehr, ihr Stand kommt aus den Zeilen daneben; auch eine aufgehobene Zahlung hängt eine Zeile an.
 */

export type BelegArt = "rechnung" | "angebot" | "auftragsbestaetigung" | "lieferschein" | "beleg";
export type ListenArt = BelegArt | "kontakt" | "artikel";

const zahlungen = (spalte: "invoice_id" | "document_id"): SQL => {
  const ziel = sql.raw(spalte);
  return sql`
    union all select ${ziel}, created_at from allocations where ${ziel} is not null
    union all select ${ziel}, created_at from cash_entries where ${ziel} is not null
    union all select ${ziel}, created_at from write_offs where ${ziel} is not null`;
};

/** Anlegen, Festschreiben und Storno einer Rechnung, die an einem anderen Beleg hängt */
const RECHNUNG_AM = sql`greatest(i.updated_at, i.locked_at, (select max(s.locked_at) from invoices s where s.corrects_id = i.id))`;

const ZEITPUNKTE: Record<ListenArt, SQL> = {
  rechnung: sql`select id, greatest(updated_at, locked_at) as am from invoices
    union all select corrects_id, locked_at from invoices where corrects_id is not null and locked_at is not null
    union all select replaces_invoice_id, locked_at from invoices where replaces_invoice_id is not null and locked_at is not null
    union all select invoice_id, created_at from invoice_settlements
    union all select invoice_id, created_at from dunnings
    union all select invoice_id, greatest(created_at, openbuch_geaendert_at) from installment_plans
    union all select s.id, a.created_at from invoices s join allocations a on a.invoice_id = s.corrects_id where s.kind = 'storno'
    union all select coalesce(new_value ->> 'invoice_id', old_value ->> 'invoice_id')::uuid, at from audit_log where table_name = 'manual_dispatches'
    ${zahlungen("invoice_id")}`,
  angebot: sql`select id, greatest(updated_at, locked_at, decided_at) as am from quotes
    union all select replaces_quote_id, greatest(updated_at, locked_at) from quotes where replaces_quote_id is not null
    union all select quote_id, created_at from order_confirmations where quote_id is not null
    union all select i.quote_id, ${RECHNUNG_AM} from invoices i where i.quote_id is not null`,
  auftragsbestaetigung: sql`select id, created_at as am from order_confirmations
    union all select order_confirmation_id, updated_at from delivery_note_drafts where order_confirmation_id is not null
    union all select order_confirmation_id, created_at from delivery_notes where order_confirmation_id is not null
    union all select n.order_confirmation_id, c.created_at from delivery_note_cancellations c join delivery_notes n on n.id = c.delivery_note_id
      where n.order_confirmation_id is not null
    union all select i.order_confirmation_id, ${RECHNUNG_AM} from invoices i where i.order_confirmation_id is not null
    union all select a.id, ${RECHNUNG_AM} from order_confirmations a join invoices i on i.quote_id = a.quote_id where i.order_confirmation_id is null`,
  lieferschein: sql`select id, updated_at as am from delivery_note_drafts
    union all select id, created_at from delivery_notes
    union all select replaces_id, created_at from delivery_notes where replaces_id is not null
    union all select delivery_note_id, created_at from delivery_note_cancellations`,
  beleg: sql`select id, greatest(updated_at, locked_at) as am from documents
    union all select document_id, created_at from document_cancellations
    union all select document_id, created_at from document_settlements
    union all select replaces_document_id, uploaded_at from documents where replaces_document_id is not null
    ${zahlungen("document_id")}`,
  kontakt: sql`select id, updated_at as am from contacts`,
  artikel: sql`select id, updated_at as am from articles`,
};

/** `id` und `am` je Zeile dieser Arten; mit `seit` nur, was sich seitdem geändert hat */
export const geaendertSql = (arten: readonly ListenArt[], seit?: string): SQL => {
  const alle = sql.join(
    arten.map((art) => ZEITPUNKTE[art]),
    sql` union all `,
  );
  return sql`select id, max(am) as am from (${alle}) z where id is not null ${seit ? sql`and am >= ${seit}::timestamptz` : sql``} group by id`;
};

/** Letzte Änderung dieser Belege */
export async function letzteAenderungen(arten: readonly ListenArt[], ids: readonly string[]): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await db.execute<{ id: string; am: Date | string }>(
    sql`select * from (${geaendertSql(arten)}) g where id = any(${sql.param([...ids])}::uuid[])`,
  );
  return new Map(rows.map((row) => [row.id, new Date(row.am)]));
}
