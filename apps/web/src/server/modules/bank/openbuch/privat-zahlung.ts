import { ownerLabels } from "@haben/core";
import type { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { PRIVATES_KONTO } from "../../../db/openbuch/konten-ohne-geld.ts";
import { today } from "../../../today.ts";
import { gbrPartnerNumberSchema, loadCompany } from "../../stammdaten/index.ts";
import { BankError } from "../bank-error.ts";
import { beginne, bucheOhneBank, offenerBeleg, zahlungSchema } from "./ohne-geld.ts";

/*
 * Geld zu einer Rechnung, das privat kam oder privat zurückging: Es zählt für Forderung, Umsatzsteuer und EÜR wie jede
 * Zahlung und ist zugleich eine Privatentnahme oder Privateinlage, in GmbH und UG eine Bewegung auf dem Verrechnungskonto des
 * Gesellschafters (privatKontoPosting). Dafür führt OpenBuch ein privates Konto ohne Bankabruf, das beim ersten Mal entsteht.
 */

export const privatZahlungSchema = zahlungSchema.extend({ partnerNumber: gbrPartnerNumberSchema.optional() });
export type PrivatZahlungInput = z.input<typeof privatZahlungSchema>;

export async function privatZahlen(actor: string, raw: PrivatZahlungInput): Promise<void> {
  const input = privatZahlungSchema.parse(raw);
  if (input.datum > today()) throw new BankError("Das Datum liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    if (!(await beginne(tx, PRIVATES_KONTO, input.id, [input.invoiceId]))) return;
    const beleg = await offenerBeleg(input.invoiceId, tx);
    if (!beleg) throw new BankError("Die Rechnung ist nicht offen.");
    if (input.betrag > Math.abs(beleg.offen)) throw new BankError("Der Betrag ist höher als der offene Betrag der Rechnung.");
    const amount = Math.sign(beleg.offen) * input.betrag;
    const labels = ownerLabels((await loadCompany(tx)).rechtsform);
    await bucheOhneBank(tx, actor, PRIVATES_KONTO, input, {
      amount,
      counterpartyName: beleg.kunde,
      purpose: `${amount > 0 ? labels.cashOut : labels.cashIn}: ${beleg.number} vom ${formatDate(input.datum)}`,
      partnerNumber: input.partnerNumber,
    });
  });
}
