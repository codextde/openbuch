import { ACCOUNTS, kalenderjahrZeitraum } from "@haben/core";
import { and, between, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { buchungstext } from "../../rechte/sicht.ts";
import type { GesamtumsatzItem } from "./gesamtumsatz-quellen.ts";

/**
 * Sachbezüge der Lohnbuchungen (Firmenwagen, Waren): steuerbare Umsätze gegen Arbeitsleistung (Abschn. 1.8 Abs. 1 und 15.23 Abs. 10
 * UStAE), sie zählen mit ihrer Bemessungsgrundlage zum Gesamtumsatz (§ 19 Abs. 2 UStG). Ein Storno steht mit Minus dabei.
 */
export async function sachbezugItems(year: number, q: Db | Tx): Promise<GesamtumsatzItem[]> {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const { von, bis } = kalenderjahrZeitraum(year);
  const steuerkonten = [ACCOUNTS.SKR03, ACCOUNTS.SKR04].flatMap((a) => Object.values(a.ust));
  const rows = await q
    .select({ id: e.id, date: e.date, label: e.description, netto: sql<number>`sum(coalesce(${l.basis}, ${l.credit} - ${l.debit}))`.mapWith(Number) })
    .from(e)
    .innerJoin(l, eq(l.entryId, e.id))
    .where(and(eq(e.sourceType, "lohnbuero"), between(e.date, von, bis), isNotNull(l.taxCode), notInArray(l.account, steuerkonten)))
    .groupBy(e.id, e.date, e.description);
  return rows.map((r) => ({
    source: "journal",
    sourceId: r.id,
    label: `Sachbezüge: ${buchungstext(r.label)}`,
    occurredOn: r.date,
    gross: null,
    net: r.netto,
    basisSource: "derived",
    classification: { kind: "domestic" },
  }));
}
