import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { kontenrahmenVorschau, wechsleKontenrahmen } from "../modules/auswertungen/index.ts";
import { kontenplan } from "../modules/jahreserklaerung/index.ts";
import { today } from "../today.ts";

/** Alle Konten des Kontenrahmens mit Zweck, Umsatzsteuer und Zeile der Gewinnermittlung, nur lesend */
export const getKontenplan = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => kontenplan(today()));

/** Was ein Wechsel des Kontenrahmens ändert und ob er gerade geht */
export const getKontenrahmenVorschau = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => kontenrahmenVorschau(today()));

export const saveKontenrahmenWechsel = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ von: z.enum(["SKR03", "SKR04"]), nummern: z.record(z.uuid(), z.string().regex(/^\d{4}$/, "Kontonummer mit vier Ziffern")) }))
  .handler(async ({ data, context }) => {
    await wechsleKontenrahmen(context.user.id, data, today());
    return { ok: true };
  });
