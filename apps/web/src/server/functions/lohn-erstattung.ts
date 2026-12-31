import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  antragSchema,
  antragVerrechnet,
  antragZuruecknehmen,
  erstattungenSeite,
  erstattungSeite,
  vermerkeAntrag,
  verrechnetSchema,
  zuschussSchema,
  zuschussUebernehmen,
} from "../modules/lohn/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

export const getErstattungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => erstattungenSeite(today()));

export const getErstattung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { id: string; monat: string }) => ({ id: detailId(data.id), monat: z.string().max(7).parse(data.monat) }))
  .handler(({ data }) => erstattungSeite(data.id, data.monat, today()));

export const vermerkeAntragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(antragSchema)
  .handler(({ data, context }) => vermerkeAntrag(context.user.id, data, today()));

export const antragZuruecknehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await antragZuruecknehmen(context.user.id, data, today());
    return { ok: true };
  });

export const antragVerrechnetFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verrechnetSchema)
  .handler(async ({ data, context }) => {
    await antragVerrechnet(context.user.id, data, today());
    return { ok: true };
  });

export const zuschussUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zuschussSchema)
  .handler(async ({ data, context }) => {
    await zuschussUebernehmen(context.user.id, data);
    return { ok: true };
  });
