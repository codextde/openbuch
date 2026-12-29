import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  kategorisiereUmsaetze,
  mehrfachSchema,
  ordneMehrereZu,
  privatSammel,
  sammelKategorieSchema,
  sammelPrivatSchema,
  suchePosten,
} from "../modules/bank/index.ts";

/* Erweiterungen von OpenBuch am Bankabgleich */

/** Offene Rechnungen, Belege und Voranmeldungen für die Auswahl am Umsatz */
export const suchePostenFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), suche: z.string().max(100) }))
  .handler(({ data }) => suchePosten(data.transactionId, data.suche));

/** Einen Umsatz mehreren Posten zuordnen, je Posten mit Teilbetrag und auf Wunsch mit Skonto */
export const ordneMehrereZuFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mehrfachSchema)
  .handler(async ({ data, context }) => {
    await ordneMehrereZu(context.user.id, data);
    return { ok: true };
  });

/** Markierte Umsätze auf eine Kategorie buchen; das Ergebnis nennt, was nicht ging */
export const kategorisiereUmsaetzeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelKategorieSchema)
  .handler(({ data, context }) => kategorisiereUmsaetze(context.user.id, data));

/** Markierte Umsätze als privat buchen bzw. auf einem privaten Konto kennzeichnen */
export const privatSammelFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(sammelPrivatSchema)
  .handler(({ data, context }) => privatSammel(context.user.id, data));
