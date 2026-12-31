import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { loeschePfaendung, pfaendungSchema, savePfaendung } from "../modules/lohn/index.ts";

export const savePfaendungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(pfaendungSchema)
  .handler(async ({ data, context }) => ({ id: await savePfaendung(context.user.id, data) }));

export const loeschePfaendungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), employeeId: z.uuid() }))
  .handler(async ({ data, context }) => {
    await loeschePfaendung(context.user.id, data);
    return { ok: true };
  });
