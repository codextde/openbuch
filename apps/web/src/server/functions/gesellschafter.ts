import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import {
  gesellschafterListe,
  gesellschafterSchema,
  gesellschafterSpeichern,
  loadCompany,
  vereinbarteEinlageLoeschen,
  vereinbarteEinlageSchema,
  vereinbarteEinlageSpeichern,
} from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

export const getGesellschafter = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const [{ rechtsform, name }, gesellschafter] = await Promise.all([loadCompany(), gesellschafterListe()]);
    return { rechtsform, name, gesellschafter, heute: today() };
  });

export const saveGesellschafterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(gesellschafterSchema)
  .handler(({ context, data }) => gesellschafterSpeichern(context.user.id, data));

export const saveVereinbarteEinlageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(vereinbarteEinlageSchema)
  .handler(({ context, data }) => vereinbarteEinlageSpeichern(context.user.id, data));

export const deleteVereinbarteEinlageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ context, data }) => vereinbarteEinlageLoeschen(context.user.id, data));
