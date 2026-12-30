import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { qontoSchema, speichereQonto, trenneQonto } from "../modules/bank/index.ts";
import { qontoAbrufen, qontoAnsicht } from "../modules/belege/index.ts";
import { today } from "../today.ts";
import { inBackground } from "./hintergrund.ts";

export const getQonto = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ verbindung: await qontoAnsicht(), heute: today() }));

export const speichereQontoFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(qontoSchema)
  .handler(({ data, context }) => speichereQonto(context.user.id, data, today()));

export const qontoAbrufenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => qontoAbrufen(context.user.id, { background: inBackground }));

export const trenneQontoFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await trenneQonto(context.user.id);
    return { ok: true };
  });
