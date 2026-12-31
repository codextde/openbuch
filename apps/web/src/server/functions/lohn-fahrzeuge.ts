import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { dienstwagenFahrtenSchema, saveDienstwagenFahrten } from "../modules/lohn/index.ts";

/** Fahrten mit dem Dienstwagen in einem Monat */
export const saveDienstwagenFahrtenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dienstwagenFahrtenSchema)
  .handler(async ({ data, context }) => {
    await saveDienstwagenFahrten(context.user.id, data);
    return { ok: true };
  });
