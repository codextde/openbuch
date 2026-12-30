import { inArray, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { cancelledIds } from "../cancelled-invoices.ts";
import { summaryColumns } from "../order-confirmations.ts";
import { invoiceListFields, invoiceListQuery, withListStatus } from "../invoices.ts";

/* Rechnungen für eine Seite der REST-API: erst die IDs in SQL gewählt, dann nur diese mit Zahlungen und Status gelesen */

/** Zeilen wie in der Rechnungsliste zu diesen IDs, in beliebiger Reihenfolge */
export async function invoicesByIds(today: string, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return withListStatus(await invoiceListQuery(invoiceListFields, inArray(schema.invoices.id, [...ids])), today);
}

/**
 * Fälligkeit und „überfällig“ für die Rechnungen, bei denen beides nicht schon in ihrer Zeile steht: offen und über die
 * Fälligkeit hinaus oder mit Ratenzahlung, bei der die erste offene Rate zählt. Alle übrigen sind nicht überfällig. Vorab
 * fällt weg, was die eigenen Zahlungen decken; die Regeln selbst wertet withListStatus aus.
 */
export async function rechnungsFaelligkeiten(today: string): Promise<{ id: string; dueDate: string; overdue: boolean }[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select i.id from invoices i
     where i.status = 'final' and i.kind = 'rechnung' and i.id not in (${cancelledIds})
       and (i.due_date < ${today}::date or exists (select 1 from installment_plans p where p.invoice_id = i.id and p.lifted_on is null))
       and i.gross > coalesce((select sum(z.amount) from (
         select amount from allocations where invoice_id = i.id union all select amount from cash_entries where invoice_id = i.id
         union all select amount from invoice_settlements where invoice_id = i.id union all select amount from write_offs where invoice_id = i.id) z), 0)`);
  const offen = await invoicesByIds(
    today,
    rows.map(({ id }) => id),
  );
  return offen.map(({ id, dueDate, listStatus }) => ({ id, dueDate, overdue: listStatus === "ueberfaellig" }));
}

/** Auftragsbestätigungen wie in ihrer Liste zu diesen IDs, in beliebiger Reihenfolge */
export const confirmationsByIds = (ids: readonly string[]) =>
  db
    .select(summaryColumns)
    .from(schema.orderConfirmations)
    .where(inArray(schema.orderConfirmations.id, [...ids]));
