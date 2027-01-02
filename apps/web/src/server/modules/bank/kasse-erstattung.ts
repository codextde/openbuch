import { ACCOUNTS, type Cents, inCents, kontaktMitEmpfaenger } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { inTransaktion } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { assertNeverNegative, CashError, type CashEntry, nextNumber } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";
import { nachtragSchema } from "./cash-income.ts";
import { angezeigterRest, assertAngezeigterRest } from "./allocation.ts";
import { ERSTATTUNG_UEBER_LADENKASSE, merkeNachtrag, pruefeLadenkasse } from "./openbuch/ladenkasse-pflicht.ts";
import { openItems } from "./offene-posten.ts";
import { invoiceBooking } from "./payment-booking.ts";
import { insertCashEntry } from "./settlement-store.ts";

/*
 * Geld bar an einen Kunden zurück: auf eine offene Stornorechnung oder Rechnungskorrektur, gebucht wie die Erstattung über
 * die Bank (invoiceBooking), nur Kasse statt Bank. Ohne solche Rechnung gibt es nichts zu erstatten: Die Umsatzsteuer
 * sinkt erst mit ihr (§ 17 Abs. 1 UStG).
 */

export const kassenErstattungSchema = z.object({
  invoiceId: z.uuid(),
  date: z.iso.date(),
  /** Cent, immer positiv: Geld geht hinaus */
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
  text: z.string().trim().max(300).default(""),
  offen: angezeigterRest,
  /** Warum eine Erstattung aus der Zeit vor der Ladenkasse erst jetzt kommt */
  nachtrag: nachtragSchema,
});

export interface Erstattungsposten {
  id: string;
  number: string;
  date: string;
  customer: string;
  /** Noch zu erstatten, ohne Vorzeichen */
  offen: Cents;
}

export async function offeneErstattungen(posten = openItems()): Promise<Erstattungsposten[]> {
  const offen = (await posten).filter((i) => i.type === "invoice" && i.open < 0);
  if (offen.length === 0) return [];
  // An einer Stornorechnung nennt der offene Posten keine Währung
  const { id, currency } = schema.invoices;
  const inEuro = await db
    .select({ id })
    .from(schema.invoices)
    .where(
      and(
        inArray(
          id,
          offen.map((i) => i.id),
        ),
        eq(currency, "EUR"),
      ),
    );
  const euro = new Set(inEuro.map((r) => r.id));
  return offen
    .filter((i) => euro.has(i.id))
    .map((i) => ({ id: i.id, number: i.number, date: i.date, customer: kontaktMitEmpfaenger(i.partyName, i.empfaenger), offen: -i.open }))
    .sort((a, b) => a.number.localeCompare(b.number));
}

/** Prüft, dass sich der Betrag erstatten lässt, und liefert die Zeilen der Buchung samt der Steuer darin */
export async function pruefeErstattung(
  tx: Tx,
  { invoiceId, date, amount, offen }: Pick<z.output<typeof kassenErstattungSchema>, "invoiceId" | "date" | "amount" | "offen">,
) {
  await lockCash(tx);
  const posten = (await offeneErstattungen()).find((p) => p.id === invoiceId);
  if (!posten) throw new CashError("Zu dieser Rechnung ist nichts mehr zu erstatten.");
  assertAngezeigterRest(posten.offen, offen);
  if (date < posten.date) throw new CashError("Die Erstattung liegt vor dem Datum der Stornorechnung oder Korrektur.");
  const books = await openBooks(tx);
  const zahlung = { bookingDate: date, counterpartyIban: null, counterpartyName: posten.customer };
  return { posten, books, ...(await invoiceBooking(tx, books, zahlung, { invoiceId, amount: -amount }, { ibanAmKontakt: false })) };
}

export async function erstatteBar(actor: string | Tx, input: z.input<typeof kassenErstattungSchema>, today: string): Promise<CashEntry> {
  const parsed = kassenErstattungSchema.parse(input);
  const { invoiceId, date, amount, text } = parsed;
  if (date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  return inTransaktion(actor, async (tx) => {
    // In einer laufenden Transaktion bucht die Ladenkasse selbst, was ihre TSE schon aufgezeichnet hat
    const wer = typeof actor === "string" ? actor : null;
    const nachtrag = wer === null ? null : await pruefeLadenkasse(tx, date, parsed.nachtrag, ERSTATTUNG_UEBER_LADENKASSE);
    const { posten, books, lines, target } = await pruefeErstattung(tx, parsed);
    const { bank, kasse } = ACCOUNTS[books.kontenrahmen];
    const id = crypto.randomUUID();
    const inhalt = text || [`Erstattung ${posten.number}`, posten.customer].filter(Boolean).join(" · ");
    const journalEntryId = await post(tx, books, {
      date,
      description: inhalt,
      sourceType: "kasse",
      sourceId: id,
      lines: lines.map((l) => (l.account === bank ? { ...l, account: kasse } : l)),
    });
    const [row] = await insertCashEntry(tx, {
      id,
      number: await nextNumber(tx),
      date,
      amount: -amount,
      kind: "rechnung",
      text: inhalt,
      invoiceId,
      taxShares: target.taxShares,
      taxSharesInvoiceId: target.taxSharesInvoiceId,
      journalEntryId,
    });
    if (wer !== null) await merkeNachtrag(tx, wer, row!.id, nachtrag);
    await assertNeverNegative(tx, date, 0);
    return row!;
  });
}
