import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ABRUFTAKTE } from "../../lib/abruftakt.ts";
import { authMiddleware } from "../middleware.ts";
import { ladeAbruftakt, speichereAbruftakt } from "../modules/bank/index.ts";

export const holeAbruftakt = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ jeTag: await ladeAbruftakt() }));

export const setzeAbruftakt = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ jeTag: z.literal(ABRUFTAKTE) }))
  .handler(async ({ data, context }) => {
    await speichereAbruftakt(context.user.id, data.jeTag);
    return { jeTag: data.jeTag };
  });
