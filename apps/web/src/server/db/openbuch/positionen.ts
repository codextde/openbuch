import { type Artikelstand, exactField, type ExactPrice } from "@haben/core";
import { asc, eq, getTableColumns, inArray, sql, type SQL } from "drizzle-orm";
import { bigint, jsonb, pgTable, text, uuid, type AnyPgColumn, type AnyPgTable } from "drizzle-orm/pg-core";
import type { Db, Tx } from "../index.ts";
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

/** Artikel an der Zeile eines gespeicherten Belegs; leere Angaben fehlen */
export interface Artikelbezug {
  articleId?: string;
  gtin?: string;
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

/**
 * Genauer Satz, zu dem ein Zeiteintrag mit Artikel auf seiner Rechnung steht, für `select(…).from(service_entries)`. Am Eintrag steht er
 * nur in Cent (billed_rate_cents); wer den Preis der Position ändert, ändert auch ihn.
 */
export const abgerechneterSatz = sql`(
  select x.unit_price_exact from invoice_lines l join openbuch_invoice_line_extras x on x.id = l.id
  where l.invoice_id = service_entries.invoice_id and x.article_id = service_entries.article_id and l.unit_price = service_entries.billed_rate_cents
  order by l.position limit 1
)`.mapWith(Number) as SQL<ExactPrice | null>;

/** Die Positionen einer Rechnung in ihrer Folge */
export const positionenDerRechnung = (tx: Db | Tx, invoiceId: string) =>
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

/**
 * Speichert Rechnungspositionen samt ihren Angaben; `rows` und `lines` stehen in derselben Folge. Storno und Korrektur nennen die
 * GTIN ihrer Rechnung, auch wenn der Artikel inzwischen eine andere hat.
 */
export async function insertInvoiceLines(
  tx: Tx,
  rows: (typeof schema.invoiceLines.$inferInsert)[],
  lines: readonly Extras[],
  correctsId: string | null,
): Promise<void> {
  const l = schema.invoiceLines;
  const stored = await tx.insert(l).values(rows).returning({ id: l.id, position: l.position });
  const original = new Map(correctsId ? (await positionenDerRechnung(tx, correctsId)).map((line) => [line.articleId, line.gtin]) : []);
  const mitGtin = lines.map((line) => (line.articleId && original.has(line.articleId) ? { ...line, gtin: original.get(line.articleId) } : line));
  await storeLineExtras(tx, invoiceLineExtras, stored, mitGtin);
}

/** Der Artikel einer Zeile mit seiner heutigen GTIN, wie ihn die Auftragsbestätigung für die Rechnung daraus festhält */
export async function artikelbezuege(tx: Tx, lines: readonly Extras[]): Promise<Artikelbezug[]> {
  const known = await knownArticles(tx, lines);
  return lines.map(({ articleId }) => artikelbezugVon(articleId && known.has(articleId) ? { articleId, gtin: known.get(articleId) } : {}));
}

export const artikelbezugVon = ({ articleId, gtin }: { articleId?: string | undefined; gtin?: string | undefined }): Artikelbezug => ({
  ...(articleId ? { articleId } : {}),
  ...(gtin ? { gtin } : {}),
});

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
