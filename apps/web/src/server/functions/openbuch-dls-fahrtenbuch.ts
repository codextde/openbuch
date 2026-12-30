import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { dlsAngaben, dlsAngabenSchema, speichereDlsAngaben } from "../modules/archiv/index.ts";

/** Angaben zum Firmenwagen für die Lohnsteuer-Prüfung (docs/fahrtenbuch.md); die Datei kommt über /api/dls-fahrtenbuch/<Jahr> */

export const getDlsAngaben = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => dlsAngaben(data));

export const saveDlsAngaben = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dlsAngabenSchema)
  .handler(({ data, context }) => speichereDlsAngaben(context.user.id, data));
