import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { importZuruecknehmenSchema, listDateiImporte, nimmImportZurueck } from "../modules/bank/index.ts";

/** Importierte Auszugsdateien eines Kontos */
export const getDateiImporte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => listDateiImporte(data));

/** Import zurücknehmen: Gegenzeile je Umsatz, der Verlauf bleibt */
export const nimmImportZurueckFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(importZuruecknehmenSchema)
  .handler(({ data, context }) => nimmImportZurueck(context.user.id, data));
