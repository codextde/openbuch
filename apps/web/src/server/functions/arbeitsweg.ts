import { isKapitalgesellschaft } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { wegeBuchen, wegeBuchungSchema, wegeSchema, wegeSpeichern, wegeStornieren, wegeUebersicht } from "../modules/arbeitsweg/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { yearSchema } from "./schemas.ts";

/** Wege zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (docs/anlagen-arbeitsweg.md) */
export const getArbeitsweg = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(async ({ data: jahr }) => {
    const company = await loadCompany();
    return { jahr, today: today(), fahrzeuge: isKapitalgesellschaft(company.rechtsform) ? [] : await wegeUebersicht(jahr) };
  });

export const saveArbeitswegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wegeSchema)
  .handler(async ({ data, context }) => {
    await wegeSpeichern(context.user.id, data);
    return { ok: true };
  });

export const bookArbeitswegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(wegeBuchungSchema)
  .handler(({ data, context }) => wegeBuchen(context.user.id, data, today()));

export const reverseArbeitswegFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await wegeStornieren(context.user.id, data);
    return { ok: true };
  });
