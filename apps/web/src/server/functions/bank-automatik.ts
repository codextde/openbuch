import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { automatikAntwortSchema, beantworteAutomatikAngebot } from "../modules/bank/index.ts";

/** Antwort auf das Angebot im Bankabgleich, eindeutige Zahlungen dieses Kontos ohne Klick zuzuordnen */
export const beantworteAutomatikFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(automatikAntwortSchema)
  .handler(async ({ data, context }) => {
    await beantworteAutomatikAngebot(context.user.id, data);
    return { ok: true };
  });
