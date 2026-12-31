import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { ordnerAbrufen, ordnerEntfernen, ordnerSchema, ordnerSpeichern, ordnerUebersicht } from "../modules/belegordner/index.ts";

/** Belegordner unter Einstellungen › Belegordner: Ordner auf dem Server und WebDAV */

const idSchema = z.object({ id: z.uuid() });

export const getBelegordner = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => ordnerUebersicht());

export const saveBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ordnerSchema)
  .handler(({ data, context }) => ordnerSpeichern(context.user.id, data));

export const removeBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    await ordnerEntfernen(context.user.id, data.id);
    return { ok: true };
  });

export const fetchBelegordner = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(idSchema)
  .handler(({ data }) => ordnerAbrufen(data.id));
