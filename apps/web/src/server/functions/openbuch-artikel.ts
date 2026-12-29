import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { articlePatchSchema, listCatalogArticles, listContactChoices, patchArticle } from "../modules/stammdaten/index.ts";
import { detailId } from "./schemas.ts";

// Der Artikel hinter einer Position, aus dem Beleg heraus: ansehen und ändern, ohne ihn zu verlassen

/** Der ganze Artikel mit interner Notiz und Rabatten; die Auswahl im Editor kennt sie nicht */
export const getArtikelZurPosition = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const [articles, contacts] = await Promise.all([listCatalogArticles(true), listContactChoices("kunde")]);
    const article = articles.find(({ id }) => id === data);
    if (!article) throw new UserError("Artikel nicht gefunden.");
    return { article, customers: contacts.filter((contact) => contact.isCustomer) };
  });

/** Preis und Texte einer Position in ihren Artikel übernehmen; was fehlt, bleibt */
export const uebernimmInArtikel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      patch: articlePatchSchema.pick({ description: true, detail: true, descriptionEn: true, detailEn: true, unitPrice: true, unitPriceExact: true }),
    }),
  )
  .handler(async ({ data, context }) => {
    const article = await patchArticle(context.user.id, data.id, data.patch);
    if (!article) throw new UserError("Artikel nicht gefunden.");
    return { ok: true };
  });
