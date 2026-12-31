import { CAR_DRIVE_KEYS, DIENSTWAGEN_LISTENPREIS_MIN, inCents, wagenZusatzFehler } from "@haben/core";
import { z } from "zod";
import { dienstwagenZusatzSchema } from "./fahrzeug-schema.ts";

const isoDate = z.iso.date("Datum im Format JJJJ-MM-TT");
const listenpreis = z
  .number({ error: "Listenpreis des Dienstwagens fehlt" })
  .int("Listenpreis des Dienstwagens in Cent")
  .min(DIENSTWAGEN_LISTENPREIS_MIN, "Der Listenpreis des Dienstwagens beträgt mindestens 100 €")
  .max(10_000_000_00);

/**
 * Dienstwagen für den Sachbezug (#2293). Welche Fälle Haben rechnet, entscheidet die Abrechnung (`lohnabrechnung` in
 * @haben/core): Ein Dienstwagen im Minijob lässt sich speichern, die Abrechnung lehnt ihn mit Grund ab.
 */
export const dienstwagenSchema = z
  .object({
    listenpreis: inCents(listenpreis),
    antrieb: z.enum(CAR_DRIVE_KEYS),
    entfernungKm: z.number().int("Entfernung zur ersten Tätigkeitsstätte in vollen Kilometern").min(0).max(1000).default(0),
    ab: isoDate,
    bis: isoDate.nullable().default(null),
    zusatz: dienstwagenZusatzSchema.optional(),
  })
  .refine((d) => d.bis === null || d.bis >= d.ab, { message: "Der Dienstwagen endet vor seinem Beginn", path: ["bis"] })
  .superRefine((d, ctx) => {
    const fehler = d.zusatz && wagenZusatzFehler(d);
    if (fehler) ctx.addIssue({ code: "custom", message: fehler });
  });
