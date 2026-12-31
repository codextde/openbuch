import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  kurzarbeitAntragSchema,
  kurzarbeitMonatIdSchema,
  kurzarbeitMonatSchema,
  kurzarbeitMonatText,
  kurzarbeitSchema,
  kurzarbeitSeite,
  loescheKurzarbeit,
  loescheKurzarbeitMonat,
  saveKurzarbeit,
  saveKurzarbeitMonat,
  vermerkeKurzarbeitAntrag,
} from "../modules/lohn/index.ts";
import { today } from "../today.ts";

export const getKurzarbeit = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(kurzarbeitMonatText)
  .handler(({ data }) => kurzarbeitSeite(data, today()));

export const saveKurzarbeitFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kurzarbeitSchema)
  .handler(({ data, context }) => saveKurzarbeit(context.user.id, data));

export const loescheKurzarbeitFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => loescheKurzarbeit(context.user.id, data));

export const saveKurzarbeitMonatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kurzarbeitMonatSchema)
  .handler(({ data, context }) => saveKurzarbeitMonat(context.user.id, data));

export const loescheKurzarbeitMonatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kurzarbeitMonatIdSchema)
  .handler(({ data, context }) => loescheKurzarbeitMonat(context.user.id, data));

export const vermerkeKurzarbeitAntragFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kurzarbeitAntragSchema)
  .handler(({ data, context }) => vermerkeKurzarbeitAntrag(context.user.id, data, today()));
