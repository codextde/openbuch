import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  freiesGeld,
  toepfeOrdnen,
  topfBericht,
  topfBewegen,
  topfBewegungLoeschen,
  topfBewegungSchema,
  topfLoeschen,
  topfSchema,
  topfSpeichern,
  topfUeberweisung,
} from "../modules/liquiditaet/index.ts";
import { today } from "../today.ts";

export const getToepfe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => topfBericht(today()));

export const getFreiesGeld = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => freiesGeld(today()));

export const saveTopfFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(topfSchema)
  .handler(async ({ data, context }) => ({ id: await topfSpeichern(context.user.id, data, today()) }));

export const orderToepfeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.uuid()).max(100))
  .handler(({ data, context }) => toepfeOrdnen(context.user.id, data));

export const deleteTopfFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => topfLoeschen(context.user.id, data));

export const moveTopfFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(topfBewegungSchema)
  .handler(({ data, context }) => topfBewegen(context.user.id, data, today()));

export const deleteTopfBewegungFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => topfBewegungLoeschen(context.user.id, data));

export const getTopfUeberweisung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data }) => topfUeberweisung(data));
