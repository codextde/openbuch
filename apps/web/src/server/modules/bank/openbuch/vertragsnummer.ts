import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../../db/index.ts";

export const vergleichbar = (spalte: string) => sql.raw(`lower(regexp_replace(${spalte}, '[^[:alnum:]]', '', 'g'))`);

/**
 * Belege, deren Nummer nicht die einer Rechnung ist: die Vertragsnummer aus der Vorlage, oder eine Nummer, die derselbe Lieferant
 * schon auf Belegen aus mehreren früheren Monaten hat. Für Zahlungen zählen sie als Belege ohne Nummer. `auchSpaeter`: Es reicht ein
 * Beleg aus einem anderen Monat, gleich ob davor oder danach.
 */
export async function mitVertragsnummer(ids: readonly string[], q: Db | Tx, { auchSpaeter = false } = {}): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await q.execute<{ id: string }>(sql`
    with gemeint as (select id from jsonb_to_recordset(${JSON.stringify(ids.map((id) => ({ id })))}::text::jsonb) as g(id uuid)),
    d as materialized (
      select d.id, ${vergleichbar("d.invoice_number")} as nummer, lower(btrim(d.supplier_name)) as name, d.recurring_document_id as vorlage,
             haben_openbuch_kontakt(d.id, d.supplier_contact_id) as kontakt, date_trunc('month', d.document_date) as monat
        from documents d where d.invoice_number <> '' and d.abgelegt_am is null)
    select z.id from d z join gemeint using (id) join recurring_documents r on r.id = z.vorlage where ${vergleichbar("r.reference")} = z.nummer
    union
    select z.id from d z join gemeint using (id)
      join d v on v.nummer = z.nummer and ${auchSpaeter ? sql`v.monat <> z.monat` : sql`v.monat < z.monat`} and (v.kontakt = z.kontakt or (v.name <> '' and v.name = z.name))
     where z.nummer <> '' group by z.id having count(distinct v.monat) >= ${auchSpaeter ? 1 : 2}`);
  return new Set(rows.map((r) => r.id));
}
