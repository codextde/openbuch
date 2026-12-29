import type { ArticleKind, ExactPrice } from "@haben/core";
import { eq, getTableColumns } from "drizzle-orm";
import { bigint, pgTable, text, uuid } from "drizzle-orm/pg-core";
import type { Tx } from "../index.ts";
import * as schema from "../schema.ts";

/*
 * Spalten, die OpenBuch an articles ergänzt. Dieselbe Tabelle ein zweites Mal beschrieben, damit schema.ts bleibt, wie sie ist:
 * Gelesen werden sie mit dem Artikel über artikelspalten, geschrieben direkt nach ihm mit storeArticleExtras.
 */
export const articleExtras = pgTable("articles", {
  id: uuid("id").primaryKey(),
  /** Genauer Einzelpreis (exact-price.ts); ändert jemand nur unit_price, leert ihn die Datenbank */
  unitPriceExact: bigint("unit_price_exact", { mode: "number" }).$type<ExactPrice>(),
  /** Lieferung oder sonstige Leistung */
  kind: text("kind").$type<ArticleKind>().notNull(),
  /** GTIN (EAN) mit geprüfter Prüfziffer; leer = keine */
  gtin: text("gtin").notNull(),
  /** Einkaufspreis netto je Einheit in Zehntausendsteln, nur intern */
  purchasePriceExact: bigint("purchase_price_exact", { mode: "number" }).$type<ExactPrice>(),
});

const { id: _id, ...extraColumns } = getTableColumns(articleExtras);
export const artikelzusatz = extraColumns;

/** Spalten für `select(…).from(schema.articles)` */
export const artikelspalten = { ...getTableColumns(schema.articles), ...extraColumns };

export type ArticleExtras = Omit<typeof articleExtras.$inferSelect, "id">;
export type Article = typeof schema.articles.$inferSelect & ArticleExtras;

/** Schreibt die genannten Zusatzspalten und liefert den ganzen Artikel, wie er danach gespeichert ist */
export async function storeArticleExtras(tx: Tx, id: string, values: { [K in keyof ArticleExtras]?: ArticleExtras[K] | undefined }): Promise<Article> {
  const read = async () => (await tx.select(artikelspalten).from(schema.articles).where(eq(schema.articles.id, id)))[0]!;
  const before = await read();
  const keys = (Object.keys(extraColumns) as (keyof ArticleExtras)[]).filter((key) => values[key] !== undefined && values[key] !== before[key]);
  if (keys.length === 0) return before;
  await tx
    .update(articleExtras)
    .set(Object.fromEntries(keys.map((key) => [key, values[key]])))
    .where(eq(articleExtras.id, id));
  return read();
}
