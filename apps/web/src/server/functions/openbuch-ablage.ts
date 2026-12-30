import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  archivartSchema,
  archivieren,
  archivierenSchema,
  bestaetigungsvorlage,
  erledigteArchivieren,
  erledigteBelege,
  lieferscheinKopieren,
  zurueckholen,
  zurueckholenSchema,
} from "../modules/rechnungen/index.ts";
import { today } from "../today.ts";

/* Archiv der Verkaufsbelege und Kopien von Auftragsbestätigung und Lieferschein (modules/rechnungen/openbuch) */

const erledigtSchema = z.object({ art: archivartSchema, bis: z.iso.date() });

export const belegeArchivieren = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(archivierenSchema)
  .handler(({ data, context }) => archivieren(context.user.id, data));

export const belegeZurueckholen = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zurueckholenSchema)
  .handler(({ data, context }) => zurueckholen(context.user.id, data));

/** Wie viele Belege „Erledigte archivieren“ bis zu diesem Tag nähme */
export const getErledigteBelege = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(erledigtSchema)
  .handler(async ({ data }) => (await erledigteBelege(data.art, data.bis, today())).length);

export const erledigteBelegeArchivieren = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(erledigtSchema)
  .handler(({ data, context }) => erledigteArchivieren(context.user.id, data.art, data.bis, today()));

/** Inhalt einer Auftragsbestätigung für das Formular ihrer Kopie */
export const getBestaetigungsvorlage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => bestaetigungsvorlage(data));

export const lieferscheinKopierenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => lieferscheinKopieren(context.user.id, data, today()));
