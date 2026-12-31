import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { korrekturNummern, korrekturNummernSchema, speichereKorrekturNummern } from "../modules/rechnungen/index.ts";
import { today } from "../today.ts";

/** Einstellungen › Rechnungen › Nummern für Stornos und Korrekturen */

export const getKorrekturNummern = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => korrekturNummern(today()));

export const saveKorrekturNummern = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(korrekturNummernSchema)
  .handler(async ({ data, context }) => {
    await speichereKorrekturNummern(context.user.id, data, today());
    return korrekturNummern(today());
  });
