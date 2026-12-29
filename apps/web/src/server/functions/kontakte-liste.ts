import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { kontakteAlsVcard } from "../modules/carddav/index.ts";
import { kontakteAlsCsv } from "../modules/datenimport/index.ts";
import {
  kontaktDubletten,
  kontaktHinweise,
  kontakteSammelaktion,
  kontakteZusammenfuehren,
  sammelaktionSchema,
  VERGLEICHS_FELDER,
  zusammenfuehrenVorschau,
} from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

export const sammelaktionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelaktionSchema)
  .handler(({ data, context }) => kontakteSammelaktion(context.user.id, data));

/** Kontakte als Datei; ohne `ids` alle */
export const exportiereKontakte = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ format: z.enum(["csv", "vcf"]), ids: z.array(z.uuid()).max(20_000).nullable() }))
  .handler(async ({ data }) => {
    const bytes = data.format === "csv" ? await kontakteAlsCsv(data.ids) : await kontakteAlsVcard(data.ids);
    return { filename: `kontakte-${today()}.${data.format}`, base64: Buffer.from(bytes).toString("base64") };
  });

export const holeDubletten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => kontaktDubletten());

export const holeKontaktHinweise = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data }) => kontaktHinweise(data));

export const holeZusammenfuehren = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ a: z.uuid(), b: z.uuid() }))
  .handler(({ data }) => zusammenfuehrenVorschau(data.a, data.b));

export const fuehreZusammen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ziel: z.uuid(), quelle: z.uuid(), vonQuelle: z.array(z.enum(VERGLEICHS_FELDER)).max(50) }))
  .handler(({ data, context }) => kontakteZusammenfuehren(context.user.id, data));
