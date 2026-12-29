import { exactOf, type ExactPrice, type Cents, toCsv, unitPriceFields, unitPriceText } from "@haben/core";
import { companyFilename } from "@haben/dokumente";
import { ARTICLE_FIELDS } from "@haben/import";
import { and, inArray, notInArray, sql } from "drizzle-orm";
import { ARTIKELART_LABEL, type ArtikelSuche, gezeigteArtikel } from "../../../lib/artikel-liste.ts";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { invoiceLineExtras, quoteLineExtras } from "../../db/openbuch/positionen.ts";
import { removeFiles, unusedFiles } from "../../datei-entfernen.ts";
import { type Article, listArticles } from "./articles.ts";
import { loadCompany } from "./company.ts";

/* Viele Artikel auf einmal: archivieren, unbenutzte löschen, als CSV-Datei mit den Spalten des Imports. */

const { articles, invoiceLines, quoteLines, serviceEntries, recurringInvoices, orderConfirmations, deliveryNotes, deliveryNoteDrafts } = schema;

/** JSON-Spalte mit Positionen, in denen der Artikel oder seine Nummer steht */
const inPositionen = (spalte: unknown) =>
  sql`(${spalte} @> jsonb_build_array(jsonb_build_object('articleId', ${articles.id})) or (${articles.number} <> '' and ${spalte} @> jsonb_build_array(jsonb_build_object('itemNumber', ${articles.number}))))`;

/**
 * Benutzt ist ein Artikel, wenn eine Position, ein Zeiteintrag oder eine Vorlage auf ihn zeigt oder seine Artikelnummer trägt.
 * Ältere Belege kennen nur die Nummer; im Zweifel bleibt der Artikel.
 */
const benutzt = sql<boolean>`(
  exists (select 1 from ${invoiceLineExtras} where ${invoiceLineExtras.articleId} = ${articles.id})
  or exists (select 1 from ${quoteLineExtras} where ${quoteLineExtras.articleId} = ${articles.id})
  or exists (select 1 from ${serviceEntries} where ${serviceEntries.articleId} = ${articles.id})
  or (${articles.number} <> '' and exists (select 1 from ${invoiceLines} where ${invoiceLines.itemNumber} = ${articles.number}))
  or (${articles.number} <> '' and exists (select 1 from ${quoteLines} where ${quoteLines.itemNumber} = ${articles.number}))
  or exists (select 1 from ${recurringInvoices} where ${inPositionen(recurringInvoices.lines)})
  or exists (select 1 from ${deliveryNoteDrafts} where ${inPositionen(deliveryNoteDrafts.lines)})
  or exists (select 1 from ${orderConfirmations} where ${inPositionen(sql`${orderConfirmations.document} -> 'lines'`)})
  or exists (select 1 from ${deliveryNotes} where ${inPositionen(sql`${deliveryNotes.document} -> 'lines'`)})
)`;

async function benutzteArtikel(q: Db | Tx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await q
    .select({ id: articles.id })
    .from(articles)
    .where(and(inArray(articles.id, [...ids]), benutzt));
  return rows.map((row) => row.id);
}

/** Löscht die Artikel, die nirgends stehen, samt Kundenrabatten und Bild. Die übrigen bleiben und kommen als Zahl zurück. */
export async function deleteArticles(actor: string, ids: readonly string[]): Promise<{ geloescht: number; benutzt: number }> {
  const { rows, inUse, unused } = await withActor(actor, async (tx) => {
    // Gesperrt, damit ein Beleg den Artikel nicht gerade übernimmt
    await tx
      .select({ id: articles.id })
      .from(articles)
      .where(inArray(articles.id, [...ids]))
      .orderBy(articles.id)
      .for("update");
    const inUse = await benutzteArtikel(tx, ids);
    const frei = and(inArray(articles.id, [...ids]), inUse.length ? notInArray(articles.id, inUse) : undefined);
    await tx.delete(schema.articleDiscounts).where(inArray(schema.articleDiscounts.articleId, tx.select({ id: articles.id }).from(articles).where(frei)));
    const rows = await tx.delete(articles).where(frei).returning({ sha256: articles.imageSha256 });
    return {
      rows,
      inUse,
      unused: await unusedFiles(
        tx,
        rows.flatMap((row) => row.sha256 ?? []),
      ),
    };
  });
  await removeFiles(unused);
  return { geloescht: rows.length, benutzt: inUse.length };
}

/** Archiviert oder holt zurück; wer schon so steht, bleibt unberührt */
export async function setArticlesArchived(actor: string, ids: readonly string[], archived: boolean): Promise<number> {
  const rows = await withActor(actor, (tx) =>
    tx
      .update(articles)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(and(inArray(articles.id, [...ids]), archived ? sql`${articles.archivedAt} is null` : sql`${articles.archivedAt} is not null`))
      .returning({ id: articles.id }),
  );
  return rows.length;
}

/** Glatte Cent als Zahl, sonst alle vier Nachkommastellen ohne Tausenderpunkt */
const preis = (exact: ExactPrice): string | Cents => {
  const price = unitPriceFields(exact);
  return price.unitPriceExact === null ? price.unitPrice : unitPriceText(price).replaceAll(".", "");
};

const FELD: Record<(typeof ARTICLE_FIELDS)[number]["key"], (a: Article) => string | number> = {
  number: (a) => a.number,
  gtin: (a) => a.gtin,
  kind: (a) => ARTIKELART_LABEL[a.kind],
  description: (a) => a.description,
  detail: (a) => a.detail,
  descriptionEn: (a) => a.descriptionEn,
  detailEn: (a) => a.detailEn,
  unit: (a) => a.unit,
  netPrice: (a) => (a.priceIncludesTax ? "" : preis(exactOf(a))),
  grossPrice: (a) => (a.priceIncludesTax ? preis(exactOf(a)) : ""),
  taxRate: (a) => a.taxRate,
  purchasePrice: (a) => (a.purchasePriceExact === null ? "" : preis(a.purchasePriceExact)),
  note: (a) => a.note,
};

/** Dieselben Spalten wie der CSV-Import: Mit Artikelnummer liest er geänderte Preise wieder ein */
export async function artikelDatei(suche: ArtikelSuche, heute: string): Promise<{ csv: string; filename: string }> {
  const [alle, { name }] = await Promise.all([listArticles({ archived: true }), loadCompany(db)]);
  const zeilen = gezeigteArtikel(alle, suche).map((a) => ARTICLE_FIELDS.map(({ key }) => FELD[key](a)));
  return { csv: toCsv([ARTICLE_FIELDS.map(({ label }) => label), ...zeilen]), filename: companyFilename(`Artikel-${heute}`, name, "csv") };
}
