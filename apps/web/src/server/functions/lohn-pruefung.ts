import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { lohnpruefungSeite } from "../modules/lohnpruefung/index.ts";
import { yearSchema } from "./schemas.ts";

export const getLohnpruefung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(yearSchema)
  .handler(({ data }) => lohnpruefungSeite(data));
