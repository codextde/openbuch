import { mahnplanSchema } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { dunningWithdrawalSchema, withdrawDunning } from "../modules/rechnungen/index.ts";
import { firmenMahnplan, kundenMahnplan, loadCompany, speichereFirmenMahnplan, speichereKundenMahnplan } from "../modules/stammdaten/index.ts";
import { detailId } from "./schemas.ts";

/* Mahnplan der Firma und der Kunden und „Mahnung zurücknehmen“; der Lauf selbst steht in zahlungserinnerung.ts */

/** Der Plan mit den Vorgaben, die für leere Felder gelten */
async function firma() {
  const [plan, { dunning }] = await Promise.all([firmenMahnplan(), loadCompany()]);
  const { fees, deadlineDays, reminderAfterDays, baseRate } = dunning;
  return { plan, einstellungen: { fees, deadlineDays, reminderAfterDays: reminderAfterDays ?? null, baseRate } };
}

export const getMahnplan = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => firma());

export const saveMahnplan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mahnplanSchema)
  .handler(({ data, context }) => speichereFirmenMahnplan(context.user.id, data));

export const getKundenMahnplan = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => ({ ...(await firma()), kunde: await kundenMahnplan(data) }));

/** null = wie in den Einstellungen */
export const saveKundenMahnplan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), plan: mahnplanSchema.nullable() }))
  .handler(({ data, context }) => speichereKundenMahnplan(context.user.id, data.id, data.plan));

export const withdrawDunningFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(dunningWithdrawalSchema)
  .handler(({ data, context }) => withdrawDunning(context.user.id, data));
