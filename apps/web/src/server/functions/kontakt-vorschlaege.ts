import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { kontaktVorschlaege, kontaktVorschlagEntscheiden } from "../modules/api/index.ts";
import { detailId } from "./schemas.ts";

/** Offene Vorschläge des KI-Assistenten für E-Mail und Anschrift, an allen Kontakten oder an einem */
export const getKontaktVorschlaege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string | undefined) => (id === undefined ? undefined : detailId(id)))
  .handler(({ data }) => kontaktVorschlaege(data));

export const kontaktVorschlagEntscheidenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), geaendertAm: z.iso.datetime(), uebernehmen: z.boolean() }))
  .handler(async ({ data, context }) => {
    await kontaktVorschlagEntscheiden(context.user.id, data);
    return { ok: true };
  });
