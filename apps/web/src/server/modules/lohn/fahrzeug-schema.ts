import { type DienstwagenZusatz, fahrradFehler, inCents, type LohnFahrrad } from "@haben/core";
import { z } from "zod";

/* Eigene Angaben zu Dienstwagen und Fahrrädern; was sich widerspricht, melden `wagenZusatzFehler` und `fahrradFehler` in @haben/core */

const isoDate = z.iso.date("Datum im Format JJJJ-MM-TT");
const monatsbetrag = (feld: string) => inCents(z.number().int(`${feld} in Cent`).min(0).max(10_000_00)).default(0);
/** Hundertstel Cent je Kilometer */
const kosten = z.number().int().min(1, "Kosten je Kilometer fehlen").max(1_000_00).nullable();

export const dienstwagenZusatzSchema = z.object({
  anschaffung: isoDate.nullable().default(null),
  satz: z.union([z.literal(100), z.literal(50), z.literal(25)]).transform((s) => s as DienstwagenZusatz["satz"]),
  privat: z.boolean().default(true),
  wege: z.enum(["monat", "fahrten"]).default("monat"),
  fahrtenbuch: z.object({ kosten, netto: kosten }).nullable().default(null),
  pauschal15: z.boolean().default(false),
  wochentage: z.number().int().min(1).max(5).default(5),
  nutzungsentgelt: monatsbetrag("Nutzungsentgelt"),
  direkt: z.boolean().default(false),
}) satisfies z.ZodType<DienstwagenZusatz, unknown>;

export const fahrraederSchema = z
  .array(
    z
      .object({
        bezeichnung: z.string().trim().max(60).default(""),
        preis: inCents(
          z.number({ error: "Der Preis des Fahrrads fehlt" }).int().min(100_00, "Der Preis des Fahrrads beträgt mindestens 100 €").max(1_000_000_00),
        ),
        ab: isoDate,
        bis: isoDate.nullable().default(null),
        zusaetzlich: z.boolean(),
        umwandlung: monatsbetrag("Gehaltsumwandlung"),
        nutzungsentgelt: monatsbetrag("Eigenanteil"),
      })
      .superRefine((r, ctx) => {
        const fehler = fahrradFehler(r);
        if (fehler) ctx.addIssue({ code: "custom", message: fehler });
      }),
  )
  .max(5, "Höchstens fünf Fahrräder je Person") satisfies z.ZodType<LohnFahrrad[], unknown>;
