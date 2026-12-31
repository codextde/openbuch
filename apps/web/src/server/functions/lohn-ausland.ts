import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { auslandSchema, auslandSeite, loescheAusland, saveAusland } from "../modules/lohn/index.ts";
import { today } from "../today.ts";

export const getAusland = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => auslandSeite(today()));

export const saveAuslandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(auslandSchema)
  .handler(({ data, context }) => saveAusland(context.user.id, data));

export const loescheAuslandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => loescheAusland(context.user.id, data));
