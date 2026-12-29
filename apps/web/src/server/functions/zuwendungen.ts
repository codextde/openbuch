import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { zuwendungEintragen, zuwendungEntfernen, zuwendungenDesBelegs, zuwendungSchema } from "../modules/belege/index.ts";
import { detailId } from "./schemas.ts";

/** Empfänger von Geschenken und freiwilligen Leistungen am Beleg (docs/belege-kategorien.md) */

export const getZuwendungen = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(detailId)
  .handler(({ data }) => zuwendungenDesBelegs(data));

export const addZuwendung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zuwendungSchema)
  .handler(async ({ data, context }) => {
    await zuwendungEintragen(context.user.id, data);
    return { ok: true };
  });

export const removeZuwendung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await zuwendungEntfernen(context.user.id, data.id);
    return { ok: true };
  });
