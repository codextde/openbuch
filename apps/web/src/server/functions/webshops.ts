import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import { entscheidungSchema, shopAbgleichen, shopSchema, shopSpeichern, shopTrennen, shopUebersicht, vorgangEntscheiden } from "../modules/shops/index.ts";

/** Webshops unter Einstellungen › Webshops: WooCommerce, Shopify, Shopware und ePages */

const idSchema = z.object({ id: z.uuid() });

export const getWebshops = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => shopUebersicht());

export const saveWebshop = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(shopSchema)
  .handler(({ data, context }) => shopSpeichern(context.user.id, data));

export const removeWebshop = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    await shopTrennen(context.user.id, data.id);
    return { ok: true };
  });

export const syncWebshop = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(({ data }) => shopAbgleichen(data.id, kleinunternehmerStand));

export const decideWebshopOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(entscheidungSchema)
  .handler(async ({ data, context }) => {
    await vorgangEntscheiden(context.user.id, data);
    return { ok: true };
  });
