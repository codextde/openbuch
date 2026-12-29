import { arbeitskostenFelder, inExactPrice, storedUnitPrice } from "@haben/core";
import { z } from "zod";
import { articleInputSchema, articlePatchSchema, createArticle, getArticle, listArticles, patchArticle, type Article } from "../stammdaten/index.ts";
import { notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { page, pageQuery, requestSchemas, responseSchemas, timestamp, UNIT_PRICE_EXACT } from "./schemas.ts";

// Ohne Pflicht-Zeilenumbrüche nach UAX #14 (BK, CR, LF, NL), an denen Typst im PDF umbricht
const articleDescription = articleInputSchema.shape.description.regex(/^[^\n\v\f\r\u0085\u2028\u2029]+$/, "Die Bezeichnung muss in einer Zeile stehen.");
const articleDescriptionEn = articleInputSchema.shape.descriptionEn
  .unwrap()
  .regex(/^[^\n\v\f\r\u0085\u2028\u2029]*$/, "Die englische Bezeichnung muss in einer Zeile stehen.");
const requiredFields = articleInputSchema.shape.requiredFields
  .unwrap()
  .describe(
    'Namen der Pflichtfelder, etwa ["Seriennummer"]: Eine Rechnung lässt sich erst festschreiben, wenn jede Position mit der Artikelnummer dazu einen Wert nennt (customFields). Nur mit number; [] = keine',
  );
const kind = articleInputSchema.shape.kind.unwrap().describe("Lieferung (produkt) oder sonstige Leistung (dienstleistung); ohne Angabe nach der Einheit");
const gtin = articleInputSchema.shape.gtin.unwrap().describe("GTIN (EAN) mit 8, 12, 13 oder 14 Ziffern und richtiger Prüfziffer; leer = keine");
const purchasePriceExact = articleInputSchema.shape.purchasePriceExact
  .unwrap()
  .describe("Einkaufspreis netto je Einheit in Zehntausendsteln, nur intern; null = keiner");
const articleCreateSchema = articleInputSchema
  .extend({
    description: articleDescription,
    descriptionEn: articleDescriptionEn.default(""),
    requiredFields: requiredFields.default([]),
    kind: kind.optional(),
    gtin: gtin.default(""),
    purchasePriceExact: purchasePriceExact.default(null),
  })
  .strict()
  .register(requestSchemas, { id: "ArticleCreate" });
const articleUpdateSchema = articlePatchSchema
  .extend({
    description: articleDescription.optional(),
    descriptionEn: articleDescriptionEn.optional(),
    requiredFields: requiredFields.optional(),
    kind: kind.optional(),
    gtin: gtin.optional(),
    purchasePriceExact: purchasePriceExact.optional(),
  })
  .register(requestSchemas, { id: "ArticlePatch" });

const articleSchema = articleInputSchema
  .extend({
    id: z.uuid(),
    requiredFields,
    kind,
    gtin,
    purchasePriceExact,
    taxRate: z.number().int().describe("Steuersatz in Basispunkten"),
    unitPriceExact: inExactPrice(z.number().int()).nullable().describe(UNIT_PRICE_EXACT),
    archived: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .register(responseSchemas, { id: "Article" });
page(articleSchema).register(responseSchemas, { id: "ArticleList" });

export const articleQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional().describe("Sucht in Artikelnummer und Bezeichnung, unabhängig von Großschreibung und Akzenten"),
    archived: z.enum(["true", "false"]).default("false").describe("true: auch archivierte Artikel"),
    ...pageQuery,
  })
  .strict();

function articleOut(article: Article): z.output<typeof articleSchema> {
  return {
    id: article.id,
    number: article.number,
    kind: article.kind,
    gtin: article.gtin,
    description: article.description,
    detail: article.detail,
    descriptionEn: article.descriptionEn,
    detailEn: article.detailEn,
    unit: article.unit,
    ...storedUnitPrice(article),
    taxRate: article.taxRate,
    priceIncludesTax: article.priceIncludesTax,
    ...arbeitskostenFelder(article),
    purchasePriceExact: article.purchasePriceExact,
    requiredFields: article.requiredFields,
    note: article.note,
    archived: article.archivedAt !== null,
    createdAt: article.createdAt.toISOString(),
    updatedAt: article.updatedAt.toISOString(),
  };
}

export async function listArticlesHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(articleQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { q, archived, limit, offset } = query.data;
  const articles = await listArticles({ q, archived: archived === "true" });
  return ok({ data: articles.slice(offset, offset + limit).map(articleOut), total: articles.length, limit, offset });
}

export async function getArticleHandler(request: ApiRequest): Promise<ApiResult> {
  const article = await getArticle(request.params.id!);
  return article ? ok(articleOut(article)) : notFound("Artikel nicht gefunden.");
}

export async function createArticleHandler(request: ApiRequest): Promise<ApiResult> {
  const input = validate(articleCreateSchema, request.body);
  if ("failure" in input) return input.failure;
  const article = await createArticle(request.actor, input.data);
  return ok(articleOut(article), 201, { Location: `/api/v1/artikel/${article.id}` });
}

export async function updateArticleHandler(request: ApiRequest): Promise<ApiResult> {
  const input = validate(articleUpdateSchema, request.body);
  if ("failure" in input) return input.failure;
  const article = await patchArticle(request.actor, request.params.id!, input.data);
  return article ? ok(articleOut(article)) : notFound("Artikel nicht gefunden.");
}
