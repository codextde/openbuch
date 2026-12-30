import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { offeneSicherheitsmeldungen, sicherheitGelesen } from "../modules/bank/index.ts";

/** Änderungen an Bankzugang und Zahlungsfreigabe, die jeder Inhaber sehen soll, bis er sie gelesen hat */
export const getSicherheitsmeldungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => offeneSicherheitsmeldungen(context.user.id));

export const liesSicherheitsmeldungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await sicherheitGelesen(context.user.id, data.id);
    return { ok: true };
  });
