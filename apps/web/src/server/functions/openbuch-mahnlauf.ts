import { basiszinsAktuell, type Mahnplan, mahnplanSchema } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { mahnBankstand } from "../modules/bank/index.ts";
import { dunningWithdrawalSchema, mahnlaufVorschau, withdrawDunning } from "../modules/rechnungen/index.ts";
import { firmenMahnplan, kundenMahnplan, loadCompany, speichereFirmenMahnplan, speichereKundenMahnplan } from "../modules/stammdaten/index.ts";
import { verlangeRecht } from "../rechte/konto.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/* Mahnplan der Firma und der Kunden und „Mahnung zurücknehmen“; der Lauf selbst steht in zahlungserinnerung.ts */

/** Der Plan mit den Vorgaben, die für leere Felder gelten */
async function firma() {
  const [plan, { dunning }] = await Promise.all([firmenMahnplan(), loadCompany()]);
  const { fees, deadlineDays, reminderAfterDays, baseRate } = dunning;
  return {
    plan,
    einstellungen: { fees, deadlineDays, reminderAfterDays: reminderAfterDays ?? null, baseRate, basiszinsAktuell: basiszinsAktuell(dunning, today()) },
  };
}

export const getMahnplan = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => firma());

export const saveMahnplan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mahnplanSchema)
  .handler(({ data, context }) => {
    verlangeRechtFuerAutomatik(context.user, data);
    return speichereFirmenMahnplan(context.user.id, data);
  });

/** Automatische Stufen erstellen und senden Mahnungen: Dafür reicht es nicht, Einstellungen ändern zu dürfen */
function verlangeRechtFuerAutomatik(user: Parameters<typeof verlangeRecht>[0], plan: Mahnplan) {
  if (Object.values(plan.stufen).some((stufe) => stufe.modus === "automatisch")) verlangeRecht(user, "festschreiben");
}

/** Wie viele E-Mails mit diesem Plan von selbst hinausgingen, für die Rückfrage vor dem Speichern */
export const getMahnlaufVorschau = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ plan: mahnplanSchema, kontaktId: z.uuid().nullable() }))
  .handler(({ data, context }) => {
    verlangeRechtFuerAutomatik(context.user, data.plan);
    return mahnlaufVorschau(data.plan, data.kontaktId, mahnBankstand, today());
  });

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
