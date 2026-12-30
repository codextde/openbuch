import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  arbeitnehmerSchema,
  arbeitnehmerSpeichern,
  aufwandskonten,
  gesellschafterSeite,
  gesellschafterSteuern,
  sondervermoegenLoeschen,
  sondervermoegenSchema,
  sondervermoegenSpeichern,
  steuerangabenSchema,
  steuerangabenSpeichern,
  verguetungBuchen,
  verguetungBuchenSchema,
} from "../modules/jahreserklaerung/index.ts";
import { today } from "../today.ts";
import { yearSchema } from "./schemas.ts";

export const getGesellschafterSteuern = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ jahr: yearSchema.optional() }))
  .handler(async ({ data }) => {
    const basis = await gesellschafterSeite(data.jahr, true);
    return { ...basis, steuern: basis.gesellschaft ? await gesellschafterSteuern(basis.year) : null };
  });

export const saveSteuerangabenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(steuerangabenSchema)
  .handler(({ context, data }) => steuerangabenSpeichern(context.user.id, data));

export const saveSondervermoegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sondervermoegenSchema)
  .handler(({ context, data }) => sondervermoegenSpeichern(context.user.id, data));

export const deleteSondervermoegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ context, data }) => sondervermoegenLoeschen(context.user.id, data));

export const getAufwandskonten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ data }) => aufwandskonten(data));

export const bucheVerguetungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verguetungBuchenSchema)
  .handler(async ({ context, data }) => {
    await verguetungBuchen(context.user.id, data, today());
  });

export const saveArbeitnehmerFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(arbeitnehmerSchema)
  .handler(({ context, data }) => arbeitnehmerSpeichern(context.user.id, data));
