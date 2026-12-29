import { createServerFn } from "@tanstack/react-start";
import { readMiddleware } from "../middleware.ts";
import { euerZeilenDerKategorien } from "../modules/jahreserklaerung/index.ts";

/** Zeile der Anlage EÜR je Ausgabenkategorie, für das Fenster „Alle Kategorien“ */
export const getEuerZeilen = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => euerZeilenDerKategorien());
