import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { datevExportStand, datevNumbersSchema, datevSteuerVorschau, saveDatevNumbers } from "../modules/auswertungen/index.ts";
import { ledgerPeriodSchema } from "../modules/buchhaltung/index.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { yearSchema } from "./schemas.ts";

export const saveDatevNumbersFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(datevNumbersSchema)
  .handler(async ({ data, context }) => {
    await saveDatevNumbers(context.user.id, data);
    return { ok: true };
  });

const zeitraum = z.object({ year: yearSchema, period: ledgerPeriodSchema });

export const getDatevSteuerVorschau = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(zeitraum.extend({ nachbuchungen: z.boolean().optional() }))
  .handler(({ data: { year, period, ...wahl } }) => datevSteuerVorschau(year, period, wahl));

/** Letzter Export zu einem Zeitraum und was seitdem dazukam (#4056), auch für die Steuerberatung */
export const getDatevExportStand = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(zeitraum)
  .handler(({ data }) => datevExportStand(data.year, data.period));
