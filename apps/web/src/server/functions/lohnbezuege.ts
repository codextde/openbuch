import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { ladeLohnarten, loescheLohnangabe, lohnangabeSchema, lohnartSchema, saveLohnangabe, saveLohnart } from "../modules/lohn/index.ts";

/** Feste und eigene Lohnarten */
export const getLohnarten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => ladeLohnarten());

export const saveLohnartFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lohnartSchema)
  .handler(async ({ data, context }) => ({ id: await saveLohnart(context.user.id, data) }));

export const saveLohnangabeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lohnangabeSchema)
  .handler(async ({ data, context }) => ({ id: await saveLohnangabe(context.user.id, data) }));

export const loescheLohnangabeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), employeeId: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loescheLohnangabe(context.user.id, data);
    return { ok: true };
  });
