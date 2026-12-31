import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { lohnjournalSeite } from "../modules/lohn/index.ts";
import { journalProtokollieren } from "../modules/personalakte/index.ts";

export const getLohnjournal = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ jahr: z.number().int().min(2000).max(2100), monat: z.number().int().min(1).max(12).nullable() }))
  .handler(async ({ data, context }) => {
    const { employeeIds, ...seite } = await lohnjournalSeite(data.jahr, data.monat);
    await journalProtokollieren(context.user.id, { ...data, employeeIds }, false);
    return seite;
  });
