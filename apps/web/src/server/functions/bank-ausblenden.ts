import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { ausblendenSchema, blendeAus, blendeEin, buchhaltungAb, buchhaltungAbSchema, einblendenSchema, setzeBuchhaltungAb } from "../modules/bank/index.ts";

/** Umsätze ausblenden: aus „Offen“ nehmen, mit Grund; das Ergebnis nennt, was nicht ging */
export const blendeAusFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausblendenSchema)
  .handler(({ data, context }) => blendeAus(context.user.id, data));

export const blendeEinFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einblendenSchema)
  .handler(({ data, context }) => blendeEin(context.user.id, data));

/** „Buchhaltung ab“ eines Kontos; `vorschau` zählt für einen noch nicht gespeicherten Tag */
export const getBuchhaltungAb = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ bankAccountId: z.uuid(), vorschau: z.iso.date().nullable() }))
  .handler(({ data }) => buchhaltungAb(data.bankAccountId, data.vorschau));

export const setzeBuchhaltungAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(buchhaltungAbSchema)
  .handler(async ({ data, context }) => {
    await setzeBuchhaltungAb(context.user.id, data);
    return { ok: true };
  });
