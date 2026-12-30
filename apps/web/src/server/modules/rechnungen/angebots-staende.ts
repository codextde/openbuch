import { inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { einmaligSql, quoteStatus, recurringIdSql, replacedBySql } from "./quotes-read.ts";

const { quotes } = schema;

/** Status und Auskunft zu einzelnen Angeboten, wie sie die Angebotsliste zeigt */
export async function angebotsStaende(ids: readonly string[], today: string, q: Db | Tx = db) {
  if (ids.length === 0) return new Map<string, never>();
  const rows = await q
    .select({
      id: quotes.id,
      status: quotes.status,
      decision: quotes.decision,
      invoiceId: quotes.invoiceId,
      validUntil: quotes.validUntil,
      recurrence: quotes.recurrence,
      recurringId: recurringIdSql,
      ...einmaligSql,
      replacedBy: replacedBySql,
      invoiceNumber: sql<string | null>`(select i.number from invoices i where i.id = ${quotes.invoiceId})`,
    })
    .from(quotes)
    .where(inArray(quotes.id, [...ids]));
  return new Map(
    rows.map((row) => [
      row.id,
      { listStatus: quoteStatus(row, today), validUntil: row.validUntil, invoiceNumber: row.invoiceNumber, replacedBy: row.replacedBy },
    ]),
  );
}
