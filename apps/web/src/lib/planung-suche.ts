import { FORM01, FORM43, PLAN_HERKUENFTE, PLAN_KOSTENARTEN } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, LETZTES_JAHR } from "./jahre.ts";

/* Adresse der Planungsseite (#1611) */

/** Ein Schlüssel hat bis zu 70 Zeichen; Proxys nehmen oft nur Adressen bis 8 KB an */
export const MAX_UEBERNOMMEN = 50;
/** `planZeileSchluessel` */
const SCHLUESSEL = new RegExp(`^(${PLAN_KOSTENARTEN.join("|")})\\|(${PLAN_HERKUENFTE.join("|")})\\|[0-9a-f-]{0,36}$`);

export const planungSuche = z.object({
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  /** Veränderung in Basispunkten, nur für den Vorschlag */
  regler: z.optional(z.int().check(z.minimum(-10_000), z.maximum(100_000))),
  verteilung: z.optional(z.enum(["saisonal", "gleichmaessig"])),
  /** Im Vorschlag aus „Nicht eingeplant“ übernommen */
  uebernommen: z.optional(z.array(z.string().check(z.regex(SCHLUESSEL))).check(z.maxLength(MAX_UEBERNOMMEN))),
  /** Veränderung je Kostenart, nur für den Vorschlag */
  raten: z.optional(z.partialRecord(z.enum(PLAN_KOSTENARTEN), z.int().check(z.minimum(-10_000), z.maximum(100_000)))),
  /** Ein anderer als der aktive Plan */
  plan: z.optional(z.uuid()),
  /** Den Vorschlag für einen weiteren Plan zeigen */
  neu: z.optional(z.literal(1)),
  leer: z.optional(z.literal(1)),
  zeile: z.optional(z.enum([...new Set([...[...FORM43, ...FORM01].map((d) => d.key), "ergebnis"])] as [string, ...string[]])),
});
