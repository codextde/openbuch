import { type SQL, sql } from "drizzle-orm";

/* Überweisungen aus OpenBuch im Kontoauszug, erkannt an der Referenz (EndToEndId), und ob ihr Geld zurückkam; `x` ist der Umsatz */

/** Die Zuordnung `z` ist nicht aufgehoben */
export const ZUORDNUNG_GILT = sql`z.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = z.id)`;

/** Referenzen, die der Umsatz nennt, als EndToEndId oder im Verwendungszweck (Spalte `ref`) */
export const REFERENZEN = sql`(select x.end_to_end_id as ref where x.end_to_end_id like 'HABEN-%'
  union select m[1] from regexp_matches(x.purpose, '(HABEN-[0-9A-Za-z]+)', 'g') m)`;

/** Von der Rückgabe aufgehoben: gegen einen anderen Umsatz verrechnet, der weder ein Storno noch ein zurückgenommener Import ist */
export const ZURUECKGEGEBEN = sql`exists (
  select 1 from bank_neutralizations n
    join bank_transactions g on g.id = case when n.transaction_id = x.id then n.counter_transaction_id else n.transaction_id end
   where (n.transaction_id = x.id or n.counter_transaction_id = x.id) and n.reverses_id is null
     and not exists (select 1 from bank_neutralizations r where r.reverses_id = n.id)
     and not exists (select 1 from openbuch_import_zurueckgenommen i where g.import_id in (i.import_id, i.gegen_import_id))
     and not exists (select 1 from bank_manual_entries m where m.transaction_id = g.id and m.reverses_id is not null))`;

/** Was von dieser Überweisung im Bankabgleich dem Lohn zugeordnet ist: abgegangen (richtung -1) oder zurückgekommen (1) */
export const alsLohnZugeordnet = (ref: SQL, richtung: 1 | -1): SQL<number> => sql<number>`(
  select coalesce(sum(abs(z.amount)), 0) from allocations z join bank_transactions x on x.id = z.transaction_id
   where z.kind = 'lohn' and sign(z.amount) = ${sql.raw(String(richtung))} and ${ZUORDNUNG_GILT} and (x.end_to_end_id = ${ref} or position(${ref} in x.purpose) > 0))`;
