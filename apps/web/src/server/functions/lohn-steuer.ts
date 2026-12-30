import { germanDay } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  ausgleichSchema,
  ausgleichUebersicht,
  elstamEintragen,
  elstamMonatSchema,
  elstamMonatVermerken,
  elstamTestlauf,
  elstamTestlaufSchema,
  elstamUebersicht,
  elstamVorgangLoeschen,
  elstamVorgangSchema,
  saveAusgleich,
} from "../modules/lohn/index.ts";

/** ELStAM je Person mit Verlauf und den abgefragten Monaten */
export const getElstam = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => elstamUebersicht(germanDay(new Date())));

export const elstamEintragenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamVorgangSchema)
  .handler(async ({ data, context }) => {
    await elstamEintragen(context.user.id, data, germanDay(new Date()));
    return { ok: true };
  });

export const elstamMonatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamMonatSchema)
  .handler(async ({ data, context }) => {
    await elstamMonatVermerken(context.user.id, data, germanDay(new Date()));
    return { ok: true };
  });

export const elstamVorgangLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await elstamVorgangLoeschen(context.user.id, data.id);
    return { ok: true };
  });

/** Amtliche Nachricht gegen die Simulation; gesendet wird nichts */
export const elstamTestlaufFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(elstamTestlaufSchema)
  .handler(({ data }) => elstamTestlauf(data));

export const getJahresausgleich = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.number().int().min(2025).max(2100))
  .handler(({ data }) => ausgleichUebersicht(data));

export const saveAusgleichFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausgleichSchema)
  .handler(async ({ data, context }) => {
    await saveAusgleich(context.user.id, data);
    return { ok: true };
  });
