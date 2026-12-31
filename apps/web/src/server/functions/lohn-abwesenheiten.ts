import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  abgeltungSchema,
  abwesenheitenDerPerson,
  abwesenheitSchema,
  ausfallSchema,
  ausfallUebernehmen,
  loescheAbwesenheit,
  loescheUrlaubBuchung,
  saveAbwesenheit,
  saveUrlaubBuchung,
  teamKalender,
  urlaubAbgelten,
  urlaubBuchungSchema,
  zuschlaegeUebernehmen,
} from "../modules/lohn/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

const einePerson = z.object({ id: z.uuid(), employeeId: z.uuid() });

export const getTeamKalender = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ jahr: z.number().int().min(2000).max(2100), monat: z.number().int().min(1).max(12) }))
  .handler(({ data }) => teamKalender(data.jahr, data.monat, today()));

export const getAbwesenheiten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data }) => abwesenheitenDerPerson(data, today()));

export const saveAbwesenheitFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abwesenheitSchema)
  .handler(({ data, context }) => saveAbwesenheit(context.user.id, data));

export const loescheAbwesenheitFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einePerson)
  .handler(({ data, context }) => loescheAbwesenheit(context.user.id, data));

export const saveUrlaubBuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(urlaubBuchungSchema)
  .handler(async ({ data, context }) => {
    await saveUrlaubBuchung(context.user.id, data);
    return { ok: true };
  });

export const loescheUrlaubBuchungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(einePerson)
  .handler(async ({ data, context }) => {
    await loescheUrlaubBuchung(context.user.id, data);
    return { ok: true };
  });

export const urlaubAbgeltenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(abgeltungSchema)
  .handler(async ({ data, context }) => {
    await urlaubAbgelten(context.user.id, data, today());
    return { ok: true };
  });

export const zuschlaegeUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausfallSchema)
  .handler(async ({ data, context }) => {
    await zuschlaegeUebernehmen(context.user.id, data);
    return { ok: true };
  });

export const ausfallUebernehmenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ausfallSchema)
  .handler(async ({ data, context }) => {
    await ausfallUebernehmen(context.user.id, data);
    return { ok: true };
  });
