import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { meineUnterlagen } from "../modules/lohn/index.ts";
import { today } from "../today.ts";

/** Eigene Abrechnungen und Bescheinigungen des angemeldeten Kontos; null ohne Verbindung mit einem Mitarbeiter */
export const getMeineUnterlagen = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => meineUnterlagen(context.user.id, today()));
