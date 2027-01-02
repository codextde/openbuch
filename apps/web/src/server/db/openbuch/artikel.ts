import type { ArticleKind, ExactPrice, Nullsteuer } from "@haben/core";
import { type Column, eq, getTableColumns, sql } from "drizzle-orm";
import { bigint, pgTable, text, uuid } from "drizzle-orm/pg-core";
import type { Tx } from "../index.ts";
import * as schema from "../schema.ts";

/*
 * Spalten, die OpenBuch an articles ergänzt. Dieselbe Tabelle ein zweites Mal beschrieben, damit schema.ts bleibt, wie sie ist:
 * Gelesen werden sie mit dem Artikel über artikelspalten, geschrieben mit ihm in einer Anweisung, damit im Audit-Log ein Eintrag steht.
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
  /** Bei 0 % Umsatzsteuer: Nullsteuersatz oder Steuerbefreiung; null = nicht angegeben oder ein anderer Satz */
  zeroTax: text("zero_tax").$type<Nullsteuer>(),
});

const { id: _id, ...extraColumns } = getTableColumns(articleExtras);
export const artikelzusatz = extraColumns;

/** Spalten für `select(…).from(schema.articles)` */
export const artikelspalten = { ...getTableColumns(schema.articles), ...extraColumns };

export type ArticleExtras = Omit<typeof articleExtras.$inferSelect, "id">;
export type Article = typeof schema.articles.$inferSelect & ArticleExtras;

type Artikelwerte = { [K in keyof Omit<Article, "id">]?: Article[K] | undefined };

const spalten: Record<string, Column> = artikelspalten;
/** Die genannten Spalten mit ihren Werten, umgewandelt wie Drizzle es je Spalte tut */
const gesetzt = (werte: Artikelwerte) =>
  Object.entries(werte).flatMap(([key, wert]) => {
    const spalte = spalten[key];
    return spalte && wert !== undefined ? [{ name: sql.identifier(spalte.name), wert: sql`${sql.param(wert, spalte)}` }] : [];
  });
const liste = (teile: Parameters<typeof sql.join>[0]) => sql.join(teile, sql`, `);

const leseArtikel = async (tx: Tx, id: string): Promise<Article> =>
  (await tx.select(artikelspalten).from(schema.articles).where(eq(schema.articles.id, id)))[0]!;

export async function legeArtikelAn(tx: Tx, werte: Artikelwerte): Promise<Article> {
  const teile = gesetzt(werte);
  const [row] = await tx.execute<{ id: string }>(
    sql`insert into ${schema.articles} (${liste(teile.map(({ name }) => name))}) values (${liste(teile.map(({ wert }) => wert))}) returning id`,
  );
  return leseArtikel(tx, row!.id);
}

/** Schreibt die genannten Spalten und liefert den ganzen Artikel, wie er danach gespeichert ist */
export async function aendereArtikel(tx: Tx, id: string, werte: Artikelwerte): Promise<Article> {
  const teile = gesetzt({ ...werte, updatedAt: new Date() });
  await tx.execute(sql`update ${schema.articles} set ${liste(teile.map(({ name, wert }) => sql`${name} = ${wert}`))} where id = ${id}`);
  return leseArtikel(tx, id);
}
