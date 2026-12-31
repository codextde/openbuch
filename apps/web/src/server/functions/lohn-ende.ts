import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { beendeBeschaeftigung, beendenSchema } from "../modules/lohn/index.ts";
import { endeSchema, endeSeite, loescheEnde, neueNummerSchema, saveEnde, saveNeueNummer } from "../modules/sv-meldungen/index.ts";
import { today } from "../today.ts";

export const getLohnende = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => endeSeite(today()));

export const saveLohnendeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(endeSchema)
  .handler(({ data, context }) => saveEnde(context.user.id, data));

export const saveNeueNummerFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(neueNummerSchema)
  .handler(({ data, context }) => saveNeueNummer(context.user.id, data));

export const loescheLohnendeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => loescheEnde(context.user.id, data));

export const beendeAlleFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(beendenSchema).min(1, "Wähl mindestens eine Person."))
  .handler(({ data, context }) => beendeBeschaeftigung(context.user.id, ...data));
