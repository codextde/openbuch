import { type Artikelstand, exactField, type ExactPrice } from "@haben/core";
import { asc, eq, getTableColumns, inArray, sql, type SQL } from "drizzle-orm";
import { bigint, jsonb, pgTable, text, uuid, type AnyPgColumn, type AnyPgTable } from "drizzle-orm/pg-core";
import type { Tx } from "../index.ts";
import * as schema from "../schema.ts";
import { articleExtras } from "./artikel.ts";

/*
 * Angaben zu einer Position, die neben den versiegelten Tabellen invoice_lines und quote_lines stehen: der genaue Einzelpreis
 * (exact-price.ts in @haben/core) und der Artikel, aus dem sie kommt. Gelesen werden sie mit der Position über
 * rechnungspositionen bzw. angebotspositionen, geschrieben direkt nach ihr mit storeLineExtras.
 */

const exactPrice = () => bigint("unit_price_exact", { mode: "number" }).$type<ExactPrice>();

export const invoiceLineExtras = pgTable("openbuch_invoice_line_extras", {
  id: uuid("id").primaryKey(),
  unitPriceExact: exactPrice(),
  articleId: uuid("article_id"),
  articleState: jsonb("article_state").$type<Artikelstand>(),
  /** GTIN des Artikels beim Speichern, für die E-Rechnung (BT-157) */
  gtin: text("gtin"),
});

export const quoteLineExtras = pgTable("openbuch_quote_line_extras", {
  id: uuid("id").primaryKey(),
  unitPriceExact: exactPrice(),
  articleId: uuid("article_id"),
  articleState: jsonb("article_state").$type<Artikelstand>(),
});

export interface LineExtras {
  unitPriceExact: ExactPrice | null;
  articleId: string | null;
  /** Stand des Artikels beim Übernehmen, nur mit articleId */
  articleState: Artikelstand | null;
  /** Nur an Rechnungen; beim Speichern ohne Angabe die des Artikels */
  gtin?: string | null;
}

type Extras = { [K in keyof LineExtras]?: LineExtras[K] | undefined };

/**
 * Unterabfrage statt Join: So bleiben die Abfragen der Positionen, wie sie sind. Die Spalte der Position steht in eigenem sql,
 * sonst schreibt Drizzle sie bei nur einer Tabelle ohne deren Namen, und `id` meinte die Zeile der Unterabfrage.
 */
const extra = (table: AnyPgTable, column: AnyPgColumn, line: AnyPgColumn) => sql`(select ${sql`${column}`} from ${table} where ${table}.id = ${sql`${line}`})`;

export const invoiceLineExtraFields = {
  unitPriceExact: extra(invoiceLineExtras, invoiceLineExtras.unitPriceExact, schema.invoiceLines.id).mapWith(Number) as SQL<ExactPrice | null>,
  articleId: extra(invoiceLineExtras, invoiceLineExtras.articleId, schema.invoiceLines.id) as SQL<string | null>,
  articleState: extra(invoiceLineExtras, invoiceLineExtras.articleState, schema.invoiceLines.id) as SQL<Artikelstand | null>,
  gtin: extra(invoiceLineExtras, invoiceLineExtras.gtin, schema.invoiceLines.id) as SQL<string | null>,
};

/** Spalten für `select(…).from(schema.invoiceLines)` */
export const rechnungspositionen = { ...getTableColumns(schema.invoiceLines), ...invoiceLineExtraFields };

/** Die Positionen einer Rechnung in ihrer Folge */
export const positionenDerRechnung = (tx: Tx, invoiceId: string) =>
  tx.select(rechnungspositionen).from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoiceId)).orderBy(asc(schema.invoiceLines.position));

/** Was eine gespeicherte Position als Eingabe mitnimmt; die GTIN gibt beim Speichern wieder der Artikel */
export const lineExtrasOf = (line: LineExtras) => ({ ...exactField(line), articleId: line.articleId, articleState: line.articleState });

/** Spalten für `select(…).from(schema.quoteLines)` */
export const angebotspositionen = {
  ...getTableColumns(schema.quoteLines),
  unitPriceExact: extra(quoteLineExtras, quoteLineExtras.unitPriceExact, schema.quoteLines.id).mapWith(Number) as SQL<ExactPrice | null>,
  articleId: extra(quoteLineExtras, quoteLineExtras.articleId, schema.quoteLines.id) as SQL<string | null>,
  articleState: extra(quoteLineExtras, quoteLineExtras.articleState, schema.quoteLines.id) as SQL<Artikelstand | null>,
};

/** Speichert Rechnungspositionen samt ihren Angaben; `rows` und `lines` stehen in derselben Folge */
export async function insertInvoiceLines(tx: Tx, rows: (typeof schema.invoiceLines.$inferInsert)[], lines: readonly Extras[]): Promise<void> {
  const l = schema.invoiceLines;
  const stored = await tx.insert(l).values(rows).returning({ id: l.id, position: l.position });
  await storeLineExtras(tx, invoiceLineExtras, stored, lines);
}

/** Nach dem Einfügen der Positionen: ihre Angaben, Zeilen nur wo es welche gibt. `stored` und `lines` hängen über die Nummer zusammen */
export async function storeLineExtras(
  tx: Tx,
  table: typeof invoiceLineExtras | typeof quoteLineExtras,
  stored: readonly { id: string; position: number }[],
  lines: readonly Extras[],
): Promise<void> {
  const known = await knownArticles(tx, lines);
  const rows = stored.flatMap(({ id, position }) => {
    const { unitPriceExact = null, articleId, articleState, gtin: eigene } = lines[position - 1] ?? {};
    const article = articleId && known.has(articleId) ? articleId : null;
    // quote_lines hat keine GTIN; Drizzle lässt die Spalte dort weg
    const gtin = (eigene === undefined ? article && known.get(article) : eigene) || null;
    return unitPriceExact === null && article === null && gtin === null
      ? []
      : [{ id, unitPriceExact, articleId: article, articleState: (article && articleState) || null, gtin }];
  });
  if (rows.length > 0) await tx.insert(table).values(rows);
}

/** Die Artikel mit ihrer GTIN. Einer kann gelöscht sein, während der Beleg offen ist; die Position gilt auch ohne ihn. */
async function knownArticles(tx: Tx, lines: readonly Extras[]): Promise<Map<string, string>> {
  const ids = [...new Set(lines.flatMap((line) => line.articleId ?? []))];
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ id: articleExtras.id, gtin: articleExtras.gtin }).from(articleExtras).where(inArray(articleExtras.id, ids));
  return new Map(rows.map((row) => [row.id, row.gtin]));
}
