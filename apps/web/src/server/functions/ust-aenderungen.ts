import { kalenderjahr } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { aenderungErledigtSchema, aenderungenNachMeldung, aenderungVermerken } from "../modules/umsatzsteuer/index.ts";
import { today } from "../today.ts";

/** Was sich seit den gesendeten Voranmeldungen eines Jahres geändert hat, ohne Angabe des laufenden */
export const getAenderungenNachMeldung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ year: z.int().min(2000).max(2100).optional() }))
  .handler(async ({ data }) => {
    const jahr = data.year ?? kalenderjahr(today());
    return { jahr, meldungen: await aenderungenNachMeldung(jahr), today: today() };
  });

export const vermerkeAenderungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(aenderungErledigtSchema)
  .handler(async ({ data, context }) => {
    await aenderungVermerken(context.user.id, data);
    return { ok: true };
  });
