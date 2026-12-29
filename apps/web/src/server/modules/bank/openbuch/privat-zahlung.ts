import { inCents, ownerLabels } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { today } from "../../../today.ts";
import { listInvoices } from "../../rechnungen/index.ts";
import { gbrPartnerNumberSchema, loadCompany } from "../../stammdaten/index.ts";
import { allocateIn } from "../allocation.ts";
import { BankError } from "../bank-error.ts";
import { lockPaymentTargets } from "../payment-booking.ts";
import { umsatzAnlegen } from "../von-hand.ts";

/*
 * Geld zu einer Rechnung, das privat kam oder privat zurückging: Es zählt für Forderung, Umsatzsteuer und EÜR wie jede
 * Zahlung und ist zugleich eine Privatentnahme oder Privateinlage, in GmbH und UG eine Bewegung auf dem Verrechnungskonto des
 * Gesellschafters (privatKontoPosting). Dafür führt OpenBuch ein privates Konto ohne Bankabruf, das beim ersten Mal entsteht.
 */

/** Immer dasselbe Konto, damit zwei gleichzeitige Einträge nicht zwei anlegen */
export const PRIVATES_KONTO = "0b0c0000-0000-4000-8000-000000000001";

/** Ein privates Bankkonto braucht in der Tabelle eine IBAN (bank_accounts_provider); in Vierergruppen liest sich das als „OHNE IBAN“ */
const OHNE_IBAN = "OHNEIBAN";

export const privatZahlungSchema = z.object({
  /** Vergibt die Oberfläche je Dialog: derselbe Klick zweimal bucht einmal */
  id: z.uuid(),
  invoiceId: z.uuid(),
  datum: z.iso.date(),
  betrag: inCents(z.number().int().min(1).max(100_000_000)),
  partnerNumber: gbrPartnerNumberSchema.optional(),
});
export type PrivatZahlungInput = z.input<typeof privatZahlungSchema>;

async function privatesKonto(tx: Tx): Promise<void> {
  const { rechtsform } = await loadCompany(tx);
  const name = rechtsform === "gmbh" || rechtsform === "ug" ? "Gesellschafter (ohne Bankabruf)" : "Privat (ohne Bankabruf)";
  await tx.insert(schema.bankAccounts).values({ id: PRIVATES_KONTO, name, iban: OHNE_IBAN, purpose: "privat" }).onConflictDoNothing();
  // Sperrt die Zeile wie ein Abruf, auch wenn es das Konto schon gab
  await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, PRIVATES_KONTO)).for("update");
}

/** Offener Betrag mit Vorzeichen: positiv kommt Geld, negativ geht es an den Kunden zurück; null, wenn nichts zu zahlen ist */
export async function privatOffen(invoiceId: string): Promise<{ offen: number; kunde: string; nummer: string; hoechstens: string } | null> {
  const [row] = await listInvoices(today(), invoiceId);
  if (row?.status !== "final" || row.kind === "storno" || row.listStatus === "storniert" || row.open === 0) return null;
  const [rechnung] = await db.select({ currency: schema.invoices.currency }).from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  if (rechnung?.currency !== "EUR") return null;
  return { offen: row.open, kunde: row.buyerName || row.contactName || "Kunde", nummer: row.number ?? "", hoechstens: today() };
}

export async function privatZahlen(actor: string, raw: PrivatZahlungInput): Promise<void> {
  const input = privatZahlungSchema.parse(raw);
  if (input.datum > today()) throw new BankError("Das Datum liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    await privatesKonto(tx);
    const [schonDa] = await tx.select({ id: schema.bankManualEntries.id }).from(schema.bankManualEntries).where(eq(schema.bankManualEntries.id, input.id));
    if (schonDa) return;
    const stand = await privatOffen(input.invoiceId);
    if (!stand) throw new BankError("Die Rechnung ist nicht offen.");
    if (input.betrag > Math.abs(stand.offen)) throw new BankError("Der Betrag ist höher als der offene Betrag der Rechnung.");
    const amount = Math.sign(stand.offen) * input.betrag;
    const ziel = { kind: "invoice" as const, invoiceId: input.invoiceId };
    await lockPaymentTargets(tx, [ziel]);
    const labels = ownerLabels((await loadCompany(tx)).rechtsform);
    const transactionId = await umsatzAnlegen(tx, input.id, PRIVATES_KONTO, {
      bookingDate: input.datum,
      amount,
      counterpartyName: stand.kunde.slice(0, 200),
      purpose: `${amount > 0 ? labels.cashOut : labels.cashIn}: ${stand.nummer} vom ${formatDate(input.datum)}`.slice(0, 500),
      counterpartyIban: null,
    });
    await tx.insert(schema.bankManualEntries).values({ id: input.id, transactionId, createdBy: actor });
    await allocateIn(tx, { ...ziel, transactionId, amount, partnerNumber: input.partnerNumber });
  });
}
