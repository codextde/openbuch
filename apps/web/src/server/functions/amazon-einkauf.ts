import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  einkaeufeAbrufen,
  einkaufNochmal,
  einkaufsuebersicht,
  einkaufszugangSchema,
  einkaufszugangSpeichern,
  einkaufszugangTrennen,
} from "../modules/amazon-einkauf/index.ts";

/** Einstellungen › Amazon Business: Rechnungen zu eigenen Einkäufen */

export const getAmazonEinkauf = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => einkaufsuebersicht());

export const saveAmazonEinkauf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einkaufszugangSchema)
  .handler(async ({ data, context }) => {
    await einkaufszugangSpeichern(context.user.id, data);
    return { ok: true };
  });

export const removeAmazonEinkauf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await einkaufszugangTrennen(context.user.id);
    return { ok: true };
  });

export const syncAmazonEinkauf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async () => {
    await einkaeufeAbrufen();
    return { ok: true };
  });

export const retryAmazonEinkauf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await einkaufNochmal(context.user.id, data.id);
    return { ok: true };
  });
