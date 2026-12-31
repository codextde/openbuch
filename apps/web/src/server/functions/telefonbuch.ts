import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { KARTEN_MAX } from "../../openbuch/kontakte/adresskarte.ts";
import { authMiddleware } from "../middleware.ts";
import { uebernahmeSchema, uebernehmeAdresskarten, vorhandeneKontakte } from "../modules/stammdaten/index.ts";

/** Welche der gelesenen Karten es unter Kontakte schon gibt; die Karten selbst bleiben bis zur Übernahme im Browser */
export const pruefeTelefonbuch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.object({ name: z.string().max(400), emails: z.array(z.string().max(320)).max(50) })).max(KARTEN_MAX))
  .handler(({ data }) => vorhandeneKontakte(data));

export const uebernehmeTelefonbuch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(uebernahmeSchema)
  .handler(({ data, context }) => uebernehmeAdresskarten(context.user.id, data));
