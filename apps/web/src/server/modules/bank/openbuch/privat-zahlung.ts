import { ownerLabels } from "@haben/core";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { PRIVATES_KONTO } from "../../../db/openbuch/konten-ohne-geld.ts";
import { today } from "../../../today.ts";
import { gbrPartnerNumberSchema, loadCompany } from "../../stammdaten/index.ts";
import { BankError } from "../bank-error.ts";
import { BAR_UEBER_LADENKASSE, laufendeLadenkasse } from "./ladenkasse-pflicht.ts";
import { beginne, bucheOhneBank, offenerBeleg, zahlungSchema } from "./ohne-geld.ts";

/*
 * Geld zu einer Rechnung, das privat kam oder privat zurückging: Es zählt für Forderung, Umsatzsteuer und EÜR wie jede
 * Zahlung und ist zugleich eine Privatentnahme oder Privateinlage, in GmbH und UG eine Bewegung auf dem Verrechnungskonto des
 * Gesellschafters (privatKontoPosting). Dafür führt OpenBuch ein privates Konto ohne Bankabruf, das beim ersten Mal entsteht.
 */

export const privatZahlungSchema = zahlungSchema.extend({
  partnerNumber: gbrPartnerNumberSchema.optional(),
  /** Ob der Kunde bar bezahlt hat; mit laufender Ladenkasse eine Pflichtangabe, denn Bargeld geht dann über sie */
  womit: z.enum(["bar", "konto"]).optional(),
});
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
    const ladenkasse = amount > 0 ? await laufendeLadenkasse(tx) : null;
    if (ladenkasse && !input.womit) throw new BankError("Kam das Geld bar oder auf ein privates Konto?", { felder: ["womit"] });
    if (ladenkasse && input.womit === "bar") throw new BankError(BAR_UEBER_LADENKASSE(ladenkasse.name), { felder: ["womit"] });
    const labels = ownerLabels((await loadCompany(tx)).rechtsform);
    await bucheOhneBank(tx, actor, PRIVATES_KONTO, input, {
      amount,
      counterpartyName: beleg.kunde,
      purpose: `${amount > 0 ? labels.cashOut : labels.cashIn}: ${beleg.number} vom ${formatDate(input.datum)}${ladenkasse ? ", auf ein privates Konto" : ""}`,
      partnerNumber: input.partnerNumber,
    });
  });
}
