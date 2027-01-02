import { arbeitskostenFelder, inExactPrice, storedUnitPrice } from "@haben/core";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { likePattern, unaccentIlike } from "../../../lib/search.ts";
import { schema } from "../../db/index.ts";
import { articleExtras } from "../../db/openbuch/artikel.ts";
import {
  articleInputSchema,
  articlePatchSchema,
  articlesByIds,
  createArticle,
  deleteArticles,
  getArticle,
  patchArticle,
  setArticleArchived,
  type Article,
} from "../stammdaten/index.ts";
import { fail, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import type { ApiRoute } from "./routes.ts";
import { UNIT_PRICE_EXACT } from "./openbuch/belegangaben.ts";
import { createUnits, mitNeuenEinheiten } from "./openbuch/einheiten.ts";
import { naechsteSeite, stammdatenFilter } from "./openbuch/listen.ts";
import { abgleichProblem, idsVon, inReihenfolge, seitenAntwort, verzeichnisSeite } from "./openbuch/verzeichnis.ts";
import { page, pageQuery, requestSchemas, responseSchemas, timestamp } from "./schemas.ts";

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
const zeroTax = articleInputSchema.shape.zeroTax
  .unwrap()
  .describe(
    "Was 0 % Umsatzsteuer hier heißt: nullsatz (§ 12 Abs. 3 UStG) oder steuerfrei (§ 4 UStG). Die Ladenkasse verkauft einen Artikel mit taxRate 0 nur mit dieser Angabe; bei einem anderen Satz bleibt sie null",
  );
const articleCreateSchema = articleInputSchema
  .extend({
    description: articleDescription,
    descriptionEn: articleDescriptionEn.default(""),
    requiredFields: requiredFields.default([]),
    kind: kind.optional(),
    gtin: gtin.default(""),
    purchasePriceExact: purchasePriceExact.default(null),
    zeroTax: zeroTax.default(null),
    createUnits,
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
    zeroTax: zeroTax.optional(),
    archived: z.boolean().optional().describe("true archiviert den Artikel, false holt ihn zurück; Belege mit ihm bleiben"),
    createUnits,
  })
  .register(requestSchemas, { id: "ArticlePatch" });

const articleSchema = articleInputSchema
  .extend({
    id: z.uuid(),
    requiredFields,
    kind,
    gtin,
    purchasePriceExact,
    zeroTax,
    taxRate: z.number().int().describe("Steuersatz in Basispunkten"),
    unitPriceExact: inExactPrice(z.number().int()).nullable().describe(UNIT_PRICE_EXACT),
    archived: z.boolean(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .register(responseSchemas, { id: "Article" });
page(articleSchema).extend(naechsteSeite).register(responseSchemas, { id: "ArticleList" });

const articleQuerySchema = z
  .object({
    q: z.string().trim().max(200).optional().describe("Sucht in Artikelnummer und Bezeichnung, unabhängig von Großschreibung und Akzenten"),
    archived: z.enum(["true", "false"]).default("false").describe("true: auch archivierte Artikel"),
    kind: kind.optional().describe("Nur Produkte oder nur Dienstleistungen"),
    gtin: z.string().trim().max(14).optional().describe("Genau diese GTIN"),
    ...stammdatenFilter,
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
    zeroTax: article.zeroTax,
    requiredFields: article.requiredFields,
    note: article.note,
    archived: article.archivedAt !== null,
    createdAt: article.createdAt.toISOString(),
    updatedAt: article.updatedAt.toISOString(),
  };
}

async function listArticlesHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(articleQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { q, archived, kind, gtin, limit, offset, ...filter } = query.data;
  const problem = abgleichProblem(filter, offset);
  if (problem) return problem;
  const { articles } = schema;
  const muster = q ? likePattern(q) : undefined;
  const wo = and(
    archived === "true" ? undefined : isNull(articles.archivedAt),
    muster ? or(unaccentIlike(articles.number, muster), unaccentIlike(articles.description, muster)) : undefined,
    kind && eq(articleExtras.kind, kind),
    gtin ? eq(articleExtras.gtin, gtin) : undefined,
  );
  const seite = await verzeichnisSeite({ arten: ["artikel"], filter, limit, offset, heute: request.today, wo: { artikel: wo } });
  return ok(seitenAntwort(seite, inReihenfolge(seite, await articlesByIds(idsVon(seite))).map(articleOut), query.data));
}

async function getArticleHandler(request: ApiRequest): Promise<ApiResult> {
  const article = await getArticle(request.params.id!);
  return article ? ok(articleOut(article)) : notFound("Artikel nicht gefunden.");
}

const createArticleHandler = mitNeuenEinheiten(create);

async function create(request: ApiRequest): Promise<ApiResult> {
  const input = validate(articleCreateSchema, request.body);
  if ("failure" in input) return input.failure;
  const article = await createArticle(request.actor, input.data);
  return ok(articleOut(article), 201, { Location: `/api/v1/artikel/${article.id}` });
}

const updateArticleHandler = mitNeuenEinheiten(update);

async function update(request: ApiRequest): Promise<ApiResult> {
  const input = validate(articleUpdateSchema, request.body);
  if ("failure" in input) return input.failure;
  const { archived, ...felder } = input.data;
  const id = request.params.id!;
  const bisher = await getArticle(id);
  if (!bisher) return notFound("Artikel nicht gefunden.");
  const geaendert = Object.keys(felder).length > 0 ? await patchArticle(request.actor, id, felder) : bisher;
  const wechselt = archived !== undefined && archived !== (bisher.archivedAt !== null);
  if (wechselt) await setArticleArchived(request.actor, id, archived);
  const article = wechselt ? await getArticle(id) : geaendert;
  return article ? ok(articleOut(article)) : notFound("Artikel nicht gefunden.");
}

/** Löscht einen Artikel, der nirgends steht; ein benutzter bleibt und lässt sich nur archivieren */
async function deleteArticleHandler(request: ApiRequest): Promise<ApiResult> {
  const id = request.params.id!;
  if (!(await getArticle(id))) return notFound("Artikel nicht gefunden.");
  const { benutzt } = await deleteArticles(request.actor, [id]);
  if (benutzt === 0) return noContent();
  return fail("conflict", "Der Artikel steht auf einem Beleg, in einer Vorlage oder in der Zeiterfassung. Archiviere ihn mit archived: true.");
}

export const ARTICLE_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/artikel",
    scope: "artikel:lesen",
    tag: "Artikel",
    summary: "Katalogartikel auflisten",
    description: "Nach Artikelnummer und Bezeichnung sortiert. Standardmäßig sind nur aktive Artikel enthalten.",
    query: articleQuerySchema,
    responses: { 200: { schema: "ArticleList", description: "Eine Seite Artikel" } },
    handler: listArticlesHandler,
  },
  {
    method: "POST",
    path: "/artikel",
    scope: "artikel:schreiben",
    tag: "Artikel",
    summary: "Katalogartikel anlegen",
    description:
      "Jeder erfolgreiche Aufruf legt einen Artikel an; eine Artikelnummer gibt es nur einmal, eine schon vergebene ist 422. Der Einzelpreis enthält bei priceIncludesTax = true die Umsatzsteuer.",
    requestBody: "ArticleCreate",
    responses: { 201: { schema: "Article", description: "Angelegt. Location zeigt auf den Artikel." } },
    errors: { 422: "Die Artikelnummer ist schon vergeben, die Einheit ist in Haben nicht bekannt, oder Pflichtfelder stehen ohne Artikelnummer da" },
    handler: createArticleHandler,
  },
  {
    method: "GET",
    path: "/artikel/{id}",
    scope: "artikel:lesen",
    tag: "Artikel",
    summary: "Katalogartikel lesen",
    responses: { 200: { schema: "Article", description: "Der Artikel" } },
    handler: getArticleHandler,
  },
  {
    method: "PATCH",
    path: "/artikel/{id}",
    scope: "artikel:schreiben",
    tag: "Artikel",
    summary: "Katalogartikel ändern",
    description: "Nur die genannten Felder ändern sich. Ein leeres Objekt gibt den Artikel zurück.",
    requestBody: "ArticlePatch",
    responses: { 200: { schema: "Article", description: "Der Artikel nach der Änderung" } },
    errors: {
      422: "Die Artikelnummer ist schon vergeben, die Einheit ist in Haben nicht bekannt, der neue Einzelpreis liegt unter einem festen Kundenrabatt, oder Pflichtfelder stehen ohne Artikelnummer da",
    },
    handler: updateArticleHandler,
  },
  {
    method: "DELETE",
    path: "/artikel/{id}",
    scope: "artikel:schreiben",
    tag: "Artikel",
    summary: "Katalogartikel löschen",
    description: "Nur, solange er auf keinem Beleg, in keiner Vorlage und in keinem Zeiteintrag steht, sonst archivieren.",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    errors: { 409: "Der Artikel ist in Benutzung" },
    handler: deleteArticleHandler,
  },
];
