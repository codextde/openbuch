import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  afaJahrZuruecknehmen,
  afaMonatlichStellen,
  anlagenAngabenSchema,
  anlagenAngabenSpeichern,
  anlageNeuErfassen,
  anlageStornieren,
  doppelteAfaStornieren,
} from "../modules/buchhaltung/index.ts";
import { today } from "../today.ts";

const storno = z.object({ id: z.uuid(), reason: z.string().trim().min(1, "Nenn einen Grund.").max(500) });

export const takeBackDepreciationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(storno.extend({ year: z.number().int() }))
  .handler(async ({ data, context }) => afaJahrZuruecknehmen(context.user.id, data));

export const cancelAssetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(storno.extend({ neu: z.boolean() }))
  .handler(async ({ data, context }) => anlageStornieren(context.user.id, data));

export const reenterAssetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => ({ id: await anlageNeuErfassen(context.user.id, data) }));

export const saveAssetDetailsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(anlagenAngabenSchema)
  .handler(async ({ data, context }) => {
    await anlagenAngabenSpeichern(context.user.id, data);
    return { ok: true };
  });

export const reverseDoubleDepreciationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), jahr: z.number().int() }))
  .handler(async ({ data, context }) => doppelteAfaStornieren(context.user.id, data, today()));

export const setMonthlyDepreciationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.boolean())
  .handler(async ({ data, context }) => {
    await afaMonatlichStellen(context.user.id, data, today());
    return { ok: true };
  });
