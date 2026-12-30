import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { auszugabrufSetzen, bankzugangLaden, eigenenZugangAnlegen, eigenenZugangLoeschen, eigenerZugangSchema } from "../modules/bank/index.ts";

/* Stand bei der Bank, eigener FinTS-Zugang, elektronische Kontoauszüge und Hilfe zu Fehlern (Einstellungen › Bank) */

export const getBankzugang = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => bankzugangLaden(context.user.id));

export const setAuszugabruf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ bankAccountId: z.uuid(), aktiv: z.boolean() }))
  .handler(async ({ data, context }) => {
    await auszugabrufSetzen(context.user.id, data);
    return { ok: true };
  });

export const eigenenZugangAnlegenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(eigenerZugangSchema)
  .handler(async ({ data, context }) => eigenenZugangAnlegen(context.user.id, data));

export const eigenenZugangLoeschenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await eigenenZugangLoeschen(context.user.id, data);
    return { ok: true };
  });
