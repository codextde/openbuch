import { eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { ZugeordneteZahlung } from "./zahlbetrag.ts";

/** Je Beleg, was von jedem Umsatz zugeordnet ist, positiv; Aufgehobenes fällt mit seiner Gegenzeile weg */
export async function zahlungenJeBeleg(ids: string[]): Promise<Map<string, ZugeordneteZahlung[]>> {
  if (ids.length === 0) return new Map();
  const { allocations, bankTransactions, documents } = schema;
  const rows = await db
    .select({
      id: documents.id,
      betrag: sql<number>`-sum(${allocations.amount})::float8`,
      vorDerRechnung: sql<boolean>`coalesce(${bankTransactions.bookingDate} < ${documents.documentDate}, false)`,
    })
    .from(allocations)
    .innerJoin(documents, eq(documents.id, allocations.documentId))
    .innerJoin(bankTransactions, eq(bankTransactions.id, allocations.transactionId))
    .where(inArray(documents.id, ids))
    .groupBy(documents.id, bankTransactions.id)
    .having(sql`sum(${allocations.amount}) <> 0`);
  const map = new Map<string, ZugeordneteZahlung[]>();
  for (const { id, ...zahlung } of rows) map.set(id, [...(map.get(id) ?? []), zahlung]);
  return map;
}
