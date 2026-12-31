import type { Meldeangaben, Verhaeltnis } from "@haben/core";
import { z } from "zod";

/* Seltene Angaben zur Person, die nur Meldungen und Krankmeldungen brauchen; Teil von `PersonAngaben` */

export const meldeangabenFelder = {
  verhaeltnis: z.enum(["", "familie", "gesellschafter"] satisfies Verhaeltnis[]).default(""),
  eigeneKasse: z.string().trim().max(100).default(""),
  eigeneKasseBetriebsnummer: z
    .string()
    .trim()
    .regex(/^(\d{8})?$/, "Die Betriebsnummer der eigenen Krankenkasse hat acht Ziffern")
    .default(""),
} satisfies Record<keyof Meldeangaben, z.ZodType>;
