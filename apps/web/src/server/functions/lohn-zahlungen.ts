import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { lohnBarSchema } from "../modules/bank/index.ts";
import { abgabenTransferSchema, lohnAbgaben } from "../modules/sv-meldungen/index.ts";
import { abgabendateiErzeugen, lohnBarAuszahlen } from "../modules/zahlungen/index.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";

/** Beiträge und Lohnsteuer zu den Abrechnungen eines Monats */
export const getLohnAbgaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) }))
  .handler(async ({ data }) => lohnAbgaben(data.year, data.month, today()));

export const createAbgabenTransferFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abgabenTransferSchema)
  .handler(async ({ data, context }) => abgabendateiErzeugen(context.user.id, data, today()));

/** Lohn bar aus der Kasse auszahlen */
export const zahleLohnBarFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(lohnBarSchema)
  .handler(async ({ data, context }) => lohnBarAuszahlen(context.user.id, data, today()));
