import { type LohnRente, type LohnVersorgungswerk, RENTENARTEN, type Rentenart } from "@haben/core";
import { z } from "zod";
import { ibanSchema } from "./vertrag-schema.ts";

/* Rente und Versorgungswerk in den Lohndaten; was sich widerspricht, meldet `versicherungFehler` in @haben/core */

const renteSchema = z.object({
  art: z.enum(["", ...(Object.keys(RENTENARTEN) as Rentenart[])]).default(""),
  verzichtAb: z.iso.date("Datum im Format JJJJ-MM-TT").nullable().default(null),
}) satisfies z.ZodType<LohnRente, unknown>;

const versorgungswerkSchema = z.object({
  name: z.string().trim().max(70),
  mitgliedsnummer: z.string().trim().max(60).default(""),
  firmenzahler: z.boolean().default(true),
  iban: ibanSchema,
}) satisfies z.ZodType<LohnVersorgungswerk, unknown>;

/** Felder von `LohnZusatz` mit Vorgabe */
export const renteFelder = {
  rente: renteSchema.default({ art: "", verzichtAb: null }),
  versorgungswerk: versorgungswerkSchema.nullable().default(null),
  aktivrenteBestaetigt: z.boolean().default(false),
};
