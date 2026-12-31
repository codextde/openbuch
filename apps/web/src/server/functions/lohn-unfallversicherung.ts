import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  loescheTarifstelle,
  loescheZuordnung,
  saveTarifstelle,
  saveUvStunden,
  saveZuordnung,
  tarifstelleSchema,
  uvStundenSchema,
  zuordnungSchema,
} from "../modules/lohn/index.ts";
import { unfallversicherungSeite } from "../modules/sv-meldungen/index.ts";
import { today } from "../today.ts";
import { yearSchema } from "./schemas.ts";

export const getUnfallversicherung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ data }) => unfallversicherungSeite(data, today()));

export const saveTarifstelleFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tarifstelleSchema)
  .handler(({ data, context }) => saveTarifstelle(context.user.id, data));

export const loescheTarifstelleFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => loescheTarifstelle(context.user.id, data));

export const saveZuordnungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zuordnungSchema)
  .handler(({ data, context }) => saveZuordnung(context.user.id, data));

export const loescheZuordnungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => loescheZuordnung(context.user.id, data));

export const saveUvStundenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(uvStundenSchema)
  .handler(({ data, context }) => saveUvStunden(context.user.id, data));
