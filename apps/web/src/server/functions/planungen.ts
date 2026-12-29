import { inBasisPoints } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PLAN_NAME_MAX } from "../../lib/plan-posten.ts";
import { authMiddleware } from "../middleware.ts";
import { planAktivieren, planKopieren, planUmbenennen } from "../modules/auswertungen/index.ts";

/* Mehrere Pläne je Wirtschaftsjahr: kopieren, umbenennen und aktiv setzen */

const stand = z.object({ id: z.uuid(), version: z.number().int().min(1) });
const name = z.string().trim().min(1, "Gib einen Namen ein.").max(PLAN_NAME_MAX);

export const kopierePlanFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), jahr: z.number().int().min(1).max(9999), name, veraenderung: inBasisPoints(z.number().int().min(-10_000).max(100_000)) }))
  .handler(({ data: { id, ...kopie }, context }) => planKopieren(context.user.id, id, kopie));

export const benennePlanFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(stand.extend({ name }))
  .handler(({ data, context }) => planUmbenennen(context.user.id, data.id, data.version, data.name));

export const aktivierePlanFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(stand)
  .handler(({ data, context }) => planAktivieren(context.user.id, data.id, data.version));
