import { randomUUID } from "node:crypto";
import { type Cents, documentOpen, formatEuro, inCents } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { angezeigterRest, assertAngezeigterRest, bookPart, type Part } from "./allocation.ts";
import { ausbuchbarerRest } from "./ausbuchbarer-rest.ts";
import { ausfallNachErstattung } from "./ausbuchung-anteile.ts";
import { BankError } from "./bank-error.ts";
import { type LockedTransaction, lockPaymentTargets, lockTransaction } from "./payment-booking.ts";
import { settledOn } from "./settled-amounts.ts";
import { bookWriteOff } from "./write-offs.ts";

/*
 * Ein Umsatz auf mehrere offene Rechnungen, Belege und Voranmeldungen (Sammelüberweisung eines Kunden, eine Zahlung für
 * mehrere Belege). Gebucht wird wie bei einer Aufteilung jeder Teil einzeln unter einer gemeinsamen Kennung, alles in einer
 * Transaktion. Anders als bei der Aufteilung darf ein Rest am Umsatz offen bleiben, und ein Teil kann seinen Posten mit
 * Skonto abschließen. Aufgehoben wird alles zusammen samt dem Skonto (allocation-reversal.ts).
 */

export const MEHRFACH_HOECHSTENS = 200;

const betrag = inCents(z.number().int());

/** `skonto`: der Rest des Postens, den die Person als Skonto vor sich hatte; der Server rechnet nach und vergleicht */
const teilSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("invoice"), invoiceId: z.uuid(), amount: betrag, skonto: betrag.optional() }),
  z.object({ kind: z.literal("document"), documentId: z.uuid(), amount: betrag, skonto: betrag.optional() }),
  z.object({ kind: z.literal("ustva"), vatReturnId: z.uuid(), amount: betrag }),
]);

type Teil = z.infer<typeof teilSchema>;

const zielVon = (teil: Teil) => (teil.kind === "invoice" ? teil.invoiceId : teil.kind === "document" ? teil.documentId : teil.vatReturnId);

export const mehrfachSchema = z.object({
  transactionId: z.uuid(),
  offen: angezeigterRest,
  partnerNumber: gbrPartnerNumberSchema.optional(),
  teile: z
    .array(teilSchema)
    .min(1)
    .max(MEHRFACH_HOECHSTENS, `Höchstens ${MEHRFACH_HOECHSTENS} Posten auf einmal.`)
    .refine((teile) => new Set(teile.map(zielVon)).size === teile.length, "Jeder Posten kann nur einmal vorkommen."),
});

export type MehrfachInput = z.infer<typeof mehrfachSchema>;

export async function ordneMehrereZu(actor: string, input: MehrfachInput): Promise<void> {
  await withActor(actor, (tx) => ordneMehrereZuIn(tx, input));
}

function pruefeSumme(teile: readonly Teil[], open: Cents) {
  if (teile.some((teil) => teil.amount === 0)) throw new BankError("Jeder Posten braucht einen Betrag.");
  const summe = teile.reduce((s, teil) => s + teil.amount, 0);
  if (Math.sign(summe) !== Math.sign(open)) throw new BankError("Die Posten zusammen müssen das Vorzeichen des Umsatzes haben.");
  if (Math.abs(summe) > Math.abs(open)) {
    throw new BankError(`Die Posten ergeben zusammen ${formatEuro(Math.abs(summe))}, offen sind nur ${formatEuro(Math.abs(open))}.`);
  }
}

/** Wie ordneMehrereZu, in einer laufenden Transaktion */
export async function ordneMehrereZuIn(tx: Tx, { transactionId, offen, partnerNumber, teile }: MehrfachInput): Promise<void> {
  const company = await openBooks(tx);
  const bank = await lockTransaction(tx, transactionId);
  if (bank.open === 0) throw new BankError("Der Umsatz ist schon ganz zugeordnet.");
  assertAngezeigterRest(bank.open, offen);
  pruefeSumme(teile, bank.open);
  await lockPaymentTargets(
    tx,
    teile.map((teil) => ({ ...teil, counterpartyIban: bank.counterpartyIban })),
  );
  const splitId = teile.length > 1 ? randomUUID() : null;
  for (const teil of teile) await bucheTeil(tx, company, bank, teil, { splitId, partnerNumber });
}

type Company = Awaited<ReturnType<typeof openBooks>>;

async function bucheTeil(
  tx: Tx,
  company: Company,
  bank: LockedTransaction,
  teil: Teil,
  { splitId, partnerNumber }: { splitId: string | null; partnerNumber?: number | undefined },
) {
  const skonto = teil.kind === "ustva" ? undefined : teil.skonto;
  if (teil.kind === "ustva" || !skonto) {
    await bookPart(tx, company, bank, { ...ohneSkonto(teil), partnerNumber }, splitId);
    return;
  }
  const rest = (await offenAm(tx, teil)) - teil.amount;
  if (Math.sign(rest) !== Math.sign(teil.amount)) throw new BankError("Skonto geht nur, wenn vom Posten nach der Zahlung noch etwas offen ist.");
  assertAngezeigterRest(rest, skonto, "Skonto wären");
  const ausfall = teil.kind === "invoice" ? await ausfallNachErstattung(tx, teil.invoiceId, rest) : undefined;
  const date = await bookPart(tx, company, bank, { ...ohneSkonto(teil), partnerNumber }, splitId, { ausfall });
  const ziel = { date, transactionId: bank.id, amount: rest };
  if (teil.kind === "invoice")
    await bookWriteOff(tx, company, { ...ziel, kind: "skonto", invoiceId: teil.invoiceId }, ausfall && { taxShares: ausfall.shares });
  else await bookWriteOff(tx, company, { ...ziel, kind: "skontoErhalten", documentId: teil.documentId });
}

function ohneSkonto(teil: Teil): Part {
  if (teil.kind === "invoice") return { kind: "invoice", invoiceId: teil.invoiceId, amount: teil.amount };
  if (teil.kind === "document") return { kind: "document", documentId: teil.documentId, amount: teil.amount };
  return { kind: "ustva", vatReturnId: teil.vatReturnId, amount: teil.amount };
}

/** Offener Betrag des Postens unter seiner Sperre; eine Rechnung mit offener Korrektur braucht erst die Korrektur */
async function offenAm(tx: Tx, teil: Exclude<Teil, { kind: "ustva" }>): Promise<Cents> {
  if (teil.kind === "invoice") {
    const i = schema.invoices;
    const [rechnung] = await tx.select({ number: i.number, status: i.status, kind: i.kind }).from(i).where(eq(i.id, teil.invoiceId));
    if (rechnung?.status !== "final" || rechnung.kind !== "rechnung") throw new BankError("Skonto gibt es nur auf eine festgeschriebene Rechnung.");
    const { offen, rest } = await ausbuchbarerRest(teil.invoiceId, tx);
    if (rest !== offen) throw new BankError(`Zu Rechnung ${rechnung.number} gibt es eine offene Korrektur. Ordne sie mit zu, statt Skonto zu buchen.`);
    return offen;
  }
  const d = schema.documents;
  const [beleg] = await tx.select({ id: d.id, gross: d.gross }).from(d).where(eq(d.id, teil.documentId));
  if (!beleg) throw new BankError("Beleg nicht gefunden.");
  return documentOpen(beleg.gross, await settledOn(tx, "document_id", beleg.id));
}
