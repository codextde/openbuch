import { createServerFn } from "@tanstack/react-start";
import { readMiddleware } from "../middleware.ts";
import { kontenplan } from "../modules/jahreserklaerung/index.ts";
import { today } from "../today.ts";

/** Alle Konten des Kontenrahmens mit Zweck, Umsatzsteuer und Zeile der Gewinnermittlung, nur lesend */
export const getKontenplan = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => kontenplan(today()));
