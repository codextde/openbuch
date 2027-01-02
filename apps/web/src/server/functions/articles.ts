import { ARTIKELBILD_BYTES } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  articleInputSchema,
  createArticle,
  customerDiscountsSchema,
  deleteArticles,
  discountsForContact,
  listCatalogArticles,
  listContactChoices,
  setArticlesArchived,
  updateArticle,
  vorschlagArtikelnummer,
} from "../modules/stammdaten/index.ts";
import { authMiddleware, verkaufMiddleware } from "../middleware.ts";
import { brauchtNullsteuer } from "../modules/ladenkasse/index.ts";
import { detailId } from "./schemas.ts";

export const getArticles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => listCatalogArticles(true));

export const getArticleCustomers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => (await listContactChoices("kunde")).filter((c) => c.isCustomer));

export const getArticleDiscounts = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(detailId)
  .handler(({ data }) => discountsForContact(data));

export const saveArticle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid().nullable(),
      article: articleInputSchema,
      discounts: customerDiscountsSchema.optional(),
      /** Neues Bild als Base64 (#3342); null löscht es, fehlt = bleibt */
      image: z
        .string()
        .max(Math.ceil((ARTIKELBILD_BYTES * 4) / 3) + 16)
        .nullable()
        .optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const image = typeof data.image === "string" ? new Uint8Array(Buffer.from(data.image, "base64")) : data.image;
    const row = data.id
      ? await updateArticle(context.user.id, data.id, data.article, data.discounts, image)
      : await createArticle(context.user.id, data.article, data.discounts, image ?? undefined);
    return { id: row.id, imageSha256: row.imageSha256 };
  });

/** Vorschlag für die Nummer eines neuen Artikels, null ohne Nummernreihe */
export const getArticleNumber = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ nummer: await vorschlagArtikelnummer() }));

/** Ob das Formular eines Artikels mit 0 % nach dem Grund fragt */
export const getBrauchtNullsteuer = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => brauchtNullsteuer());

const auswahl = z.array(z.uuid()).min(1).max(5000);

export const archiveArticles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: auswahl, archived: z.boolean() }))
  .handler(async ({ data, context }) => ({ anzahl: await setArticlesArchived(context.user.id, data.ids, data.archived) }));

/** Nur Artikel, die auf keinem Beleg stehen; die übrigen zählt `benutzt` */
export const removeArticles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids: auswahl }))
  .handler(({ data, context }) => deleteArticles(context.user.id, data.ids));
