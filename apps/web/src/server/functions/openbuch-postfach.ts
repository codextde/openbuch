import { createServerFn } from "@tanstack/react-start";
import { adressmail } from "../../openbuch/postfach/adressmail.ts";
import { authMiddleware } from "../middleware.ts";
import { postfachZusatz, postfachZusatzSchema, speicherePostfachZusatz } from "../modules/belege/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";

/** Mail an einen Lieferanten mit der Adresse für Rechnungen; null, solange keine eingetragen ist */
export const getAdressmail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { adresse } = await postfachZusatz();
    return adresse ? adressmail(adresse, (await loadCompany()).name) : null;
  });

export const savePostfachZusatz = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(postfachZusatzSchema)
  .handler(async ({ data, context }) => {
    await speicherePostfachZusatz(context.user.id, data);
    return { ok: true };
  });
