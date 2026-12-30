import { datumDeutsch, DUNNING_LEVELS, type DunningLevel } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { dunningWithdrawals } from "../../../db/openbuch/mahnen.ts";
import { withdrawLinksOf } from "../../kundenlinks/index.ts";
import { copyAddress, mitSignatur, MailError, send } from "../../mail/index.ts";
import { DunningError, dunningsFor } from "../dunning.ts";
import { blindCopy, loadDunning, type OutgoingMail, outgoingMailSchema, pflichtangaben, signaturVorschau } from "../invoice-mail.ts";
import { ansprechpartnerEmailOf, empfaengerMitQuelle } from "../mail-empfaenger.ts";
import { belegVersand, mailChoices, markenAbsender } from "../mail-vorlagen.ts";
import { invoiceValues } from "../mail-werte.ts";
import { mailNamen } from "./mail-namen.ts";
import { mitDateien } from "./versand-dateien.ts";

/*
 * „Mahnung zurücknehmen“: Das Schreiben bleibt unverändert stehen, wie es hinausging, und trägt den Vermerk mit Grund. Es zählt für
 * keine Stufe mehr, seine Gebühr wird nicht mehr verlangt, und sein Kundenlink öffnet nicht mehr.
 */

export const dunningWithdrawalSchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(1, "Nenn einen Grund.").max(500),
});

export async function withdrawDunning(actor: string, input: z.input<typeof dunningWithdrawalSchema>): Promise<void> {
  const { id, reason } = dunningWithdrawalSchema.parse(input);
  await withActor(actor, async (tx) => {
    const { dunnings: d, invoices } = schema;
    const [dunning] = await tx.select({ invoiceId: d.invoiceId }).from(d).where(eq(d.id, id));
    if (!dunning) throw new DunningError("Mahnung nicht gefunden.");
    // Dieselbe Sperre wie beim Mahnen (dunningDocument): Eine gleichzeitige nächste Stufe sieht die Rücknahme oder war vorher da
    await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, dunning.invoiceId)).for("update");
    const vorher = (await dunningsFor([dunning.invoiceId], tx)).find((m) => m.id === id);
    if (vorher?.withdrawnAt) throw new DunningError("Die Mahnung ist schon zurückgenommen.");
    await tx.insert(dunningWithdrawals).values({ id, reason, createdBy: actor });
    await withdrawLinksOf(tx, { kind: "mahnung", id });
  });
}

async function laden(id: string) {
  const { dunning, invoice } = await loadDunning(id);
  if (!dunning.withdrawnAt) throw new MailError("Die Mahnung ist nicht zurückgenommen.");
  return { dunning, invoice };
}

/** Vorschlag, mit dem der Kunde von der Rücknahme erfährt */
export async function ruecknahmeMailDraft(id: string, senderName = "") {
  const { dunning, invoice } = await laden(id);
  const versand = await belegVersand(invoice);
  const { art, nummer, datum } = invoiceValues(invoice, 0, "", "de");
  const werte = {
    ...{ art, nummer, datum, ...mailNamen(invoice.buyer, "de") },
    stufe: DUNNING_LEVELS[dunning.level as DunningLevel].label,
    mahndatum: datumDeutsch(dunning.date),
  };
  const templates = mailChoices(versand, "ruecknahme", "de", werte, senderName);
  const empfaenger = await empfaengerMitQuelle(invoice, "mahnung");
  return {
    to: empfaenger.to,
    empfaengerQuelle: empfaenger.quelle,
    subject: templates[0]!.subject,
    body: templates[0]!.body,
    templates,
    ansprechpartnerEmail: ansprechpartnerEmailOf(invoice.buyer),
    ...signaturVorschau(versand),
    attachments: [],
    absender: markenAbsender(versand),
    configured: Boolean(versand.settings),
    copyPossible: copyAddress(versand.settings) !== "",
  };
}

export async function sendRuecknahmeMail(actor: string, id: string, input: OutgoingMail) {
  const mail = outgoingMailSchema.parse(input);
  const { invoice } = await laden(id);
  const { settings, company, marke, signatur } = await belegVersand(invoice);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  const cc = mail.ansprechpartnerCopy ? ansprechpartnerEmailOf(invoice.buyer) : "";
  return send(actor, {
    kind: "ruecknahme",
    to: mail.to,
    ...(cc ? { cc } : {}),
    ...blindCopy(mail, settings),
    ...(marke ? { absender: marke } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.body, signatur, pflichtangaben(company)),
    attachments: await mitDateien({ ...invoice, kind: "ruecknahme", language: "de" }, mail, []),
    invoiceId: invoice.id,
    dunningId: id,
  });
}
