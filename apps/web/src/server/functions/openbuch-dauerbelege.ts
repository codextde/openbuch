import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { DauerbelegValues } from "../../lib/dauerbeleg-werte.ts";
import { authMiddleware } from "../middleware.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import {
  DAUEREINNAHME_AKTIONEN,
  dauerbelegInputSchema,
  dauerbelegOhneUpload,
  dauereinnahmeAktion,
  dauereinnahmeSchema,
  dauereinnahmeSpeichern,
  eigenbelegErgaenzen,
  getDauereinnahme,
  runDueDauereinnahmen,
  setzeGleichBuchen,
} from "../modules/belege/index.ts";
import { today } from "../today.ts";

/* Zusätze zu den Dauerbelegen: gleich buchen, Eigenbeleg statt Vertrag und wiederkehrende Einnahmen */

export const saveGleichBuchen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), an: z.boolean() }))
  .handler(({ data, context }) => setzeGleichBuchen(context.user.id, data.id, data.an));

/** Neuer Dauerbeleg ohne Upload: Entwurf, Eigenbeleg oder die Datei eines Belegs. Mit Upload legt ihn saveDauerbeleg an */
export const createDauerbelegOhneUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      vorlage: z.custom<DauerbelegValues>().transform((v) => dauerbelegInputSchema.parse(v)),
      herkunft: z.discriminatedUnion("art", [
        z.object({ art: z.literal("spaeter") }),
        z.object({ art: z.literal("eigenbeleg") }),
        z.object({ art: z.literal("beleg"), belegId: z.uuid() }),
      ]),
      gleichBuchen: z.boolean(),
    }),
  )
  .handler(async ({ data: { vorlage, ...wahl }, context }) => ({ id: await dauerbelegOhneUpload(context.user.id, context.user.name, vorlage, wahl) }));

export const createVorlagenEigenbeleg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => eigenbelegErgaenzen(context.user.id, context.user.name, data));

/** Speichert und bucht gleich, was schon fällig ist; `grund`, wenn das nicht ging */
export const saveDauereinnahme = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), angaben: dauereinnahmeSchema }))
  .handler(async ({ data, context }) => {
    const id = await dauereinnahmeSpeichern(context.user.id, data.id, data.angaben);
    await runDueDauereinnahmen(today(), kleinunternehmerStand);
    return { id, grund: (await getDauereinnahme(id))?.lastError ?? null };
  });

export const changeDauereinnahme = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), aktion: z.enum(DAUEREINNAHME_AKTIONEN) }))
  .handler(({ data, context }) => dauereinnahmeAktion(context.user.id, data.id, data.aktion, today()));
