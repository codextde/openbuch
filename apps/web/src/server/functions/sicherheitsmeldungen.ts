import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { offeneHinweise } from "../modules/konto/index.ts";
import { offeneSicherheitsmeldungen, sicherheitGelesen } from "../modules/bank/index.ts";

/** Änderungen an Bankzugang und Zahlungsfreigabe, die jeder Inhaber sehen soll, bis er sie gelesen hat, und Hinweise, die per E-Mail nicht ankamen */
export const getSicherheitsmeldungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => ({
    meldungen: await offeneSicherheitsmeldungen(context.user.id),
    nichtZugestellt: await offeneHinweise(context.user.id),
  }));

export const liesSicherheitsmeldungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await sicherheitGelesen(context.user.id, data.id);
    return { ok: true };
  });
