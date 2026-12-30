import { createServerFn } from "@tanstack/react-start";
import { einbehaltFaelligStellen, einbehaltWiederSpaeter } from "../modules/rechnungen/index.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Sicherheitseinbehalt einer Rechnung schon heute fällig stellen; `id` ist die Rechnung */
export const einbehaltFaelligStellenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => einbehaltFaelligStellen(context.user.id, data, today()));

export const einbehaltWiederSpaeterFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(({ data, context }) => einbehaltWiederSpaeter(context.user.id, data));
