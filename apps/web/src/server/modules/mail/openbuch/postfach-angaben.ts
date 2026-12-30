import { eq } from "drizzle-orm";
import type { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { mailAccounts } from "../../../db/openbuch/mail.ts";
import { MailError } from "../errors.ts";
import { mailCommonSchema } from "../settings.ts";
import { verbundenesKonto } from "./postfach-konto.ts";

/** Absender und Erinnerungen am verbundenen Postfach; der Zugang selbst ändert sich nur durch Verbinden und Trennen */
export const postfachAngabenSchema = mailCommonSchema.pick({
  ...{ fromAddress: true, fromName: true, replyTo: true, reminderTo: true, remindersEnabled: true, reminderDays: true, pruefwertMail: true },
});

export async function savePostfachAngaben(actor: string, input: z.input<typeof postfachAngabenSchema>): Promise<void> {
  const { fromAddress, reminderDays, ...angaben } = postfachAngabenSchema.parse(input);
  const updatedAt = new Date();
  await withActor(actor, async (tx) => {
    const konto = await verbundenesKonto(tx);
    if (!konto) throw new MailError("Es ist kein Postfach verbunden.");
    await tx.update(mailAccounts).set({ fromAddress, updatedAt }).where(eq(mailAccounts.id, konto.id));
    const werte = { ...angaben, reminderDays: [...new Set(reminderDays)].sort((a, b) => b - a), updatedAt };
    await tx.update(schema.mailSettings).set(werte).where(eq(schema.mailSettings.id, 1));
  });
}
