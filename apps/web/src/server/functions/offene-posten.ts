import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { POSTEN_ART } from "../../lib/offene-posten-auswahl.ts";
import { readMiddleware } from "../middleware.ts";
import { offenePosten } from "../modules/auswertungen/index.ts";
import { today } from "../today.ts";

/** Offene Posten je Geschäftspartner mit Zahlungen, auch zu einem vergangenen Stichtag */
export const getOffenePosten = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ art: z.enum(POSTEN_ART), stand: z.iso.date().optional() }))
  .handler(({ data }) => offenePosten(data.art, data.stand, today()));
