import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { einliefernGutschrift } from "../modules/belege/index.ts";

/** Erhaltene Gutschrift (#2584) oder eigene Ausgangsrechnung aus einem Beleg als wartende Ausgangsrechnung einliefern */
export const alsGutschriftUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), art: z.enum(["gutschrift", "rechnung"]) }))
  .handler(({ data, context }) => einliefernGutschrift(context.user.id, data.id, data.art));
