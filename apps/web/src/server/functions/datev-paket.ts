import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { datevPaketPlan } from "../modules/archiv/index.ts";
import {
  datevKontoSchema,
  datevOffenes,
  datevOptionenSchema,
  kanzleiBuchungstext,
  ladeDatevKonten,
  speichereDatevKonto,
  speichereDatevOptionen,
  speichereKanzleiBuchungstext,
} from "../modules/auswertungen/index.ts";
import { ledgerPeriodSchema } from "../modules/buchhaltung/index.ts";
import { yearSchema } from "./schemas.ts";

const zeitraum = z.object({ year: yearSchema, period: ledgerPeriodSchema });
const paket = zeitraum.extend({ modus: z.enum(["stapel", "vorschlag"]), nachbuchungen: z.boolean().optional() });

const ohneJahr = (period: string) => (period === "jahr" ? undefined : period);

/** Welche Belege mitgehen, in wie vielen Teilen, und was fehlt */
export const getDatevPaketPlan = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(paket)
  .handler(({ data: { period, ...wahl } }) => datevPaketPlan({ ...wahl, zeitraum: ohneJahr(period) }));

/** Offene Punkte und Nachbuchungen vor dem Download */
export const getDatevOffenes = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(zeitraum)
  .handler(({ data }) => datevOffenes(data.year, ohneJahr(data.period)));

export const saveDatevOptionen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(datevOptionenSchema)
  .handler(async ({ data, context }) => {
    await speichereDatevOptionen(context.user.id, data);
    return { ok: true };
  });

export const saveDatevKonto = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(datevKontoSchema)
  .handler(async ({ data, context }) => {
    await speichereDatevKonto(context.user.id, data);
    return ladeDatevKonten(data.kontenrahmen);
  });

export const getKanzleiBuchungstext = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ documentId: z.uuid() }))
  .handler(({ data }) => kanzleiBuchungstext(data.documentId));

export const saveKanzleiBuchungstext = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.uuid(), text: z.string().max(500) }))
  .handler(async ({ data, context }) => {
    await speichereKanzleiBuchungstext(context.user.id, data.documentId, data.text);
    return kanzleiBuchungstext(data.documentId);
  });
