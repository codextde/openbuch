import { inBasisPoints, inCents, type LohnVorsorge, type LohnVwl, VORSORGE_WEGE, vorsorgeFehler, vwlFehler, type VorsorgeWeg } from "@haben/core";
import { isValidIban } from "@haben/elster";
import { z } from "zod";

/* Verträge zur Betriebsrente und zu vermögenswirksamen Leistungen; was sich widerspricht, melden `vorsorgeFehler` und `vwlFehler` in @haben/core */

const isoDate = z.iso.date("Datum im Format JJJJ-MM-TT");
const betrag = (feld: string) => inCents(z.number().int(`${feld} in Cent`).min(0).max(100_000_00)).default(0);
const text = (laenge: number) => z.string().trim().max(laenge).default("");
export const ibanSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/\s/g, "").toUpperCase())
  .refine((s) => s === "" || isValidIban(s), "Die IBAN stimmt nicht")
  .default("");

const eindeutig = (vertraege: readonly { id: string }[]) => new Set(vertraege.map((v) => v.id)).size === vertraege.length;

export const vorsorgeSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        weg: z.enum(Object.keys(VORSORGE_WEGE) as [VorsorgeWeg, ...VorsorgeWeg[]]),
        anbieter: z.string().trim().min(1, "Der Anbieter der Betriebsrente fehlt").max(70),
        vertragsnummer: text(60),
        ab: isoDate,
        bis: isoDate.nullable().default(null),
        abstand: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]).default(1),
        umwandlung: betrag("Umwandlung"),
        einmalzahlung: z.boolean().default(false),
        zuschuss: inBasisPoints(z.number().int().min(0).max(10_000)).default(1500),
        arbeitgeber: betrag("Beitrag der Firma"),
        foerderung: z.boolean().default(false),
        beitrag2016: betrag("Beitrag im Jahr 2016"),
        ruht: z.boolean().default(false),
        lastschrift: z.boolean().default(false),
        iban: ibanSchema,
        zweck: text(140),
      })
      .superRefine((v, ctx) => {
        const fehler = vorsorgeFehler(v);
        if (fehler) ctx.addIssue({ code: "custom", message: fehler });
      }),
  )
  .max(5, "Höchstens fünf Verträge zur Betriebsrente")
  .refine(eindeutig, "Ein Vertrag ist doppelt") satisfies z.ZodType<LohnVorsorge[], unknown>;

export const vwlSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        institut: z.string().trim().min(1, "Das Institut für die vermögenswirksamen Leistungen fehlt").max(70),
        vertragsnummer: text(60),
        ab: isoDate,
        bis: isoDate.nullable().default(null),
        betrag: betrag("Vermögenswirksame Leistungen"),
        arbeitgeber: betrag("Anteil der Firma"),
        ruht: z.boolean().default(false),
        lastschrift: z.boolean().default(false),
        iban: ibanSchema,
        zweck: text(140),
      })
      .superRefine((v, ctx) => {
        const fehler = vwlFehler(v);
        if (fehler) ctx.addIssue({ code: "custom", message: fehler });
      }),
  )
  .max(3, "Höchstens drei Verträge für vermögenswirksame Leistungen")
  .refine(eindeutig, "Ein Vertrag ist doppelt") satisfies z.ZodType<LohnVwl[], unknown>;
