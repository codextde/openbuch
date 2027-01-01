import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  brichKartenzahlungAb,
  entscheideKartenzahlung,
  entscheideKartenzahlungSchema,
  kartengeraetSchema,
  type Kartenergebnis,
  kartenzugangSchema,
  koppleKartengeraet,
  kopplungSchema,
  kurzbeleg,
  pruefeKartenzahlung,
  starteKartenzahlung,
  starteKartenzahlungSchema,
  sucheKartengeraete,
  trenneKartengeraet,
  verbindeKartengeraet,
} from "../modules/ladenkasse/index.ts";
import { detailId } from "./schemas.ts";

/* Ladenkasse: am Kartengerät bezahlen; verbinden und trennen darf es nur der Inhaber */

/** Stand der Zahlung für den Bildschirm; ist sie durch, gleich mit dem Beleg */
const mitBeleg = async ({ id, stand, hinweis, vorgangId }: Kartenergebnis) => ({
  id,
  stand,
  hinweis,
  beleg: stand === "bezahlt" ? await kurzbeleg(vorgangId) : null,
});

export const starteKartenzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(starteKartenzahlungSchema)
  .handler(async ({ data, context }) => mitBeleg(await starteKartenzahlung(context.user.id, data)));

export const pruefeKartenzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => mitBeleg(await pruefeKartenzahlung(context.user.id, data)));

export const brichKartenzahlungAbFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => mitBeleg(await brichKartenzahlungAb(context.user.id, data)));

export const entscheideKartenzahlungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(entscheideKartenzahlungSchema)
  .handler(async ({ data, context }) => mitBeleg(await entscheideKartenzahlung(context.user.id, data)));

export const sucheKartengeraeteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kartenzugangSchema)
  .handler(({ data }) => sucheKartengeraete(data));

export const koppleKartengeraetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kopplungSchema)
  .handler(({ data }) => koppleKartengeraet(data));

export const verbindeKartengeraetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kartengeraetSchema)
  .handler(({ data, context }) => verbindeKartengeraet(context.user.id, data));

export const trenneKartengeraetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await trenneKartengeraet(context.user.id, data);
    return { ok: true };
  });
