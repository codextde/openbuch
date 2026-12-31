import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { erweiterungenStand, erweiterungTrennen, QUELLNAMEN } from "../modules/erweiterungen/index.ts";

/** Einstellungen › Erweiterungen: was verbunden ist, und trennen */

export const getErweiterungen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => erweiterungenStand());

export const disconnectErweiterung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ quelle: z.enum(QUELLNAMEN), id: z.string().max(100) }))
  .handler(async ({ data, context }) => {
    await erweiterungTrennen(context.user.id, data.quelle, data.id);
    return erweiterungenStand();
  });
