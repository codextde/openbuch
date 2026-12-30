import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../../db/index.ts";
import type { Invoice } from "../invoices.ts";

/**
 * Ob eine inzwischen stornierte Rechnung dieselbe Bauleistung (§ 13b UStG) schon gemeldet hat. Ihr Storno hat die Meldung in seinem Monat
 * zurückgenommen; die neue Rechnung zählt dann mit ihrem Datum und nicht noch einmal rückwirkend im Monat nach der Leistung.
 *
 * Eine Schlussrechnung erkennt man am gemeinsamen Abschlag, jede andere an Kunde und Leistungstag. Ein Rechnungsaustausch braucht das
 * nicht: Dort bleibt die Meldung der ersten Rechnung stehen (invoicePostingAllowed).
 */
export async function bauleistungNeuAusgestellt(
  { id, variant, issueDate }: Pick<Invoice, "id" | "variant" | "issueDate">,
  leistung: string,
  q: Db | Tx,
): Promise<boolean> {
  const dieselbe =
    variant === "schluss"
      ? sql`exists (select 1 from invoice_lines a join invoice_lines b on b.deduction_of = a.deduction_of where a.invoice_id = r.id and b.invoice_id = ${id})`
      : sql`r.contact_id = (select i.contact_id from invoices i where i.id = ${id}) and coalesce(r.service_date, r.service_to, r.service_from) = ${leistung}`;
  const rows = await q.execute(sql`
    select 1 from invoices r join invoices s on s.corrects_id = r.id and s.kind = 'storno' and s.status = 'final'
     where r.kind = 'rechnung' and r.status = 'final' and r.tax_treatment = 'bauleistung_13b' and r.variant is not distinct from ${variant}
       and s.issue_date <= ${issueDate} and ${dieselbe}
       and r.locked_at < coalesce((select i.locked_at from invoices i where i.id = ${id}), now())
     limit 1`);
  return rows.length > 0;
}
