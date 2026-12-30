import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ipSpeichern, setzeIpSpeichern } from "../anmeldung-geraet.ts";
import { authMiddleware } from "../middleware.ts";
import { anmeldungen, protokollFilterSchema, protokollPersonen, protokollSeite } from "../modules/protokoll/index.ts";

/** Einstellungen › Änderungsprotokoll; nur für Inhaber, weil auch Lohn und persönliche Angaben darin stehen */
export const getProtokoll = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(protokollFilterSchema)
  .handler(async ({ data }) => ({ ...(await protokollSeite(data)), personen: await protokollPersonen() }));

export const getAnmeldungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(protokollFilterSchema.pick({ person: true, von: true, bis: true }))
  .handler(async ({ data }) => ({ anmeldungen: await anmeldungen(data), personen: await protokollPersonen(), ipSpeichern: await ipSpeichern() }));

export const setIpSpeichernFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.boolean())
  .handler(async ({ data, context }) => {
    await setzeIpSpeichern(context.user.id, data);
    return { ok: true };
  });
