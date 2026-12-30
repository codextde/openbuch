import { bauabzugBetrag, einbehaltTeile, formatEuro, inCents, ratenStand, type Rechtsform, TAX_TREATMENTS } from "@haben/core";
import { and, eq, inArray, isNull, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { BAUABZUGSKONTO, KONTEN_NUR_AN_DER_RECHNUNG, KONTEN_OHNE_BANK, PRIVATES_KONTO, VERRECHNUNGSKONTO } from "../../../db/openbuch/konten-ohne-geld.ts";
import { today } from "../../../today.ts";
import {
  BAUABZUGSTEUER,
  type InvoicePayment,
  invoicePaymentList,
  listInvoices,
  listInvoicesOfContact,
  ratenplaeneFor,
  settleInvoices,
} from "../../rechnungen/index.ts";
import { kontaktangaben, loadCompany } from "../../stammdaten/index.ts";
import { allocateIn } from "../allocation.ts";
import { reverseAllocation, reverseAllocationIn } from "../allocation-reversal.ts";
import { BankError } from "../bank-error.ts";
import { lockPaymentTargets } from "../payment-booking.ts";
import { umsatzAnlegen, umsatzStornieren } from "../von-hand.ts";

/*
 * Zahlungen ohne Geld auf der Bank, als Umsätze eigener Konten (db/openbuch/konten-ohne-geld.ts). So zählen sie für Forderung,
 * Umsatzsteuer und EÜR wie jede Zahlung, auch bei verschiedenen Steuersätzen:
 * - Verrechnung (§ 387 BGB): Das Guthaben eines Kunden aus einer Korrektur oder einem Storno bezahlt eine andere Rechnung. Die
 *   Rechnung gilt als bezahlt, das Guthaben als ausgezahlt, dazwischen steht das Verrechnungskonto auf null. Rechnung und ihre
 *   eigene Korrektur verrechnet weiter settleInvoices.
 * - Bauabzugsteuer (§ 48 EStG): 15 % zahlt der Kunde ans Finanzamt statt an dich. Für die Umsatzsteuer ist das Entgelt mit der
 *   Zahlung des Rests ganz vereinnahmt (BMF-Schreiben vom 27.12.2002, Rz. 83 und 84).
 * Wohin sie buchen, steht in gegenkonto.ts.
 */

/** Die Tabelle verlangt für private Konten eine IBAN (bank_accounts_provider); in Vierergruppen liest sich das als „OHNE IBAN“ */
const KONTEN = {
  [PRIVATES_KONTO]: { iban: "OHNEIBAN", name: (r: Rechtsform) => (r === "gmbh" || r === "ug" ? "Gesellschafter (ohne Bankabruf)" : "Privat (ohne Bankabruf)") },
  [VERRECHNUNGSKONTO]: { iban: "OHNEIBAN2", name: () => "Verrechnungen (ohne Bankabruf)" },
  [BAUABZUGSKONTO]: { iban: "OHNEIBAN3", name: () => "Bauabzugsteuer (ohne Bankabruf)" },
};
type KontoOhneBank = keyof typeof KONTEN;

/** Legt das Konto beim ersten Mal an und sperrt seine Zeile wie ein Abruf */
async function sperreKonto(tx: Tx, id: KontoOhneBank): Promise<void> {
  const { iban, name } = KONTEN[id];
  await tx
    .insert(schema.bankAccounts)
    .values({ id, name: name((await loadCompany(tx)).rechtsform), iban, purpose: "privat" })
    .onConflictDoNothing();
  await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, id)).for("update");
}

export const zahlungSchema = z.object({
  /** Vergibt die Oberfläche je Dialog: derselbe Klick zweimal bucht einmal */
  id: z.uuid(),
  invoiceId: z.uuid(),
  datum: z.iso.date(),
  betrag: inCents(z.number().int().min(1).max(100_000_000_00)),
});
export type ZahlungOhneBank = z.output<typeof zahlungSchema>;

export interface OffenerBeleg {
  id: string;
  number: string;
  kunde: string;
  issueDate: string;
  kind: "rechnung" | "korrektur" | "storno";
  /** Mit Vorzeichen: positiv kommt Geld, negativ geht es an den Kunden zurück */
  offen: number;
  contactId: string | null;
  correctsId: string | null;
}

/** Beleg in Euro mit offenem Betrag; null, wenn nichts zu zahlen ist */
export async function offenerBeleg(invoiceId: string, q: Db | Tx = db): Promise<OffenerBeleg | null> {
  const [row] = await listInvoices(today(), invoiceId, q);
  return row ? ((await inEuro([row], q))[0] ?? null) : null;
}

async function inEuro(rows: Awaited<ReturnType<typeof listInvoices>>, q: Db | Tx): Promise<OffenerBeleg[]> {
  const offene = rows.filter((r) => r.status === "final" && r.listStatus !== "storniert" && r.open !== 0);
  if (offene.length === 0) return [];
  const { id, currency } = schema.invoices;
  const ids = offene.map((r) => r.id);
  const euro = new Set(
    (
      await q
        .select({ id })
        .from(schema.invoices)
        .where(and(inArray(id, ids), eq(currency, "EUR")))
    ).map((r) => r.id),
  );
  return offene
    .filter((r) => euro.has(r.id))
    .map((r) => ({
      id: r.id,
      number: r.number ?? "",
      kunde: r.buyerName || r.contactName ? r.customerLabel : "Kunde",
      issueDate: r.issueDate,
      kind: r.kind,
      offen: r.open,
      contactId: r.contactId,
      correctsId: r.correctsId,
    }));
}

/** Womit sich der Beleg verrechnen lässt: offene Rechnungen oder Guthaben desselben Kunden. Laufkundschaft sind viele Kunden. */
export async function verrechenbareBelege(beleg: OffenerBeleg): Promise<OffenerBeleg[]> {
  if (!beleg.contactId || (beleg.kind === "rechnung") === beleg.offen < 0 || (await kontaktangaben(beleg.contactId)).systemkontakt) return [];
  const alle = await inEuro(await listInvoicesOfContact(today(), beleg.contactId), db);
  return alle.filter((r) => Math.sign(r.offen) === -Math.sign(beleg.offen) && (r.kind === "rechnung") === r.offen > 0);
}

/** Umsatz auf dem Konto samt Zuordnung. `id` gibt es danach nur einmal (bank_manual_entries), ein zweiter Klick bucht nichts. */
export async function bucheOhneBank(
  tx: Tx,
  actor: string,
  konto: KontoOhneBank,
  { id, invoiceId, datum }: Omit<ZahlungOhneBank, "betrag">,
  umsatz: { amount: number; counterpartyName: string; purpose: string; partnerNumber?: number | undefined },
): Promise<void> {
  const { amount, partnerNumber, counterpartyName, purpose } = umsatz;
  const transactionId = await umsatzAnlegen(tx, id, konto, {
    bookingDate: datum,
    amount,
    counterpartyName: counterpartyName.slice(0, 200),
    purpose: purpose.slice(0, 500),
    counterpartyIban: null,
  });
  await tx.insert(schema.bankManualEntries).values({ id, transactionId, createdBy: actor });
  await allocateIn(tx, { kind: "invoice", invoiceId, transactionId, amount, partnerNumber });
}

/** Sperrt Konto und Belege; false, wenn der Eintrag schon gebucht ist */
export async function beginne(tx: Tx, konto: KontoOhneBank, id: string, invoiceIds: string[]): Promise<boolean> {
  await sperreKonto(tx, konto);
  const [schonDa] = await tx.select({ id: schema.bankManualEntries.id }).from(schema.bankManualEntries).where(eq(schema.bankManualEntries.id, id));
  if (schonDa) return false;
  await lockPaymentTargets(
    tx,
    invoiceIds.map((invoiceId) => ({ kind: "invoice", invoiceId })),
  );
  return true;
}

/** Eine Verrechnung besteht aus zwei Umsätzen: Die Kennung des zweiten ist die des ersten mit umgeklappter letzter Stelle */
const gegenstueck = (id: string) => id.slice(0, -1) + (Number.parseInt(id.at(-1)!, 16) ^ 1).toString(16);

export const verrechnungSchema = zahlungSchema.extend({ gegenId: z.uuid("Wähle, womit du verrechnest.") });

export async function verrechnen(actor: string, raw: z.input<typeof verrechnungSchema>): Promise<void> {
  const input = verrechnungSchema.parse(raw);
  const { id, invoiceId, gegenId, datum, betrag } = input;
  if (datum > today()) throw new BankError("Das Datum liegt in der Zukunft.");
  const [eines, anderes] = [await offenerBeleg(invoiceId), await offenerBeleg(gegenId)];
  // Eigene Korrektur: Die Steuer hängt an ihr und ihrer Rechnung (withAdvanceVatChange), dafür gibt es eine eigene Tabelle
  if (eines && anderes && (eines.correctsId === gegenId || anderes.correctsId === invoiceId) && ![eines.kind, anderes.kind].includes("storno")) {
    await settleInvoices(actor, { invoiceId, counterInvoiceId: gegenId, amount: betrag, date: datum, note: `Verrechnet mit ${anderes.number}` });
    return;
  }
  await withActor(actor, async (tx) => {
    if (!(await beginne(tx, VERRECHNUNGSKONTO, id, [invoiceId, gegenId]))) return;
    const [a, b] = [await offenerBeleg(invoiceId, tx), await offenerBeleg(gegenId, tx)];
    if (!a || !b) throw new BankError("Einer der beiden Belege ist nicht mehr offen.");
    if (!a.contactId || a.contactId !== b.contactId) throw new BankError("Verrechnen lassen sich nur Belege desselben Kunden.");
    const [rechnung, guthaben] = a.offen > 0 ? [a, b] : [b, a];
    if (rechnung.kind !== "rechnung" || guthaben.kind === "rechnung" || guthaben.offen >= 0)
      throw new BankError("Verrechnen lässt sich eine offene Rechnung mit einem Guthaben aus Korrektur oder Storno.");
    const hoechstens = Math.min(rechnung.offen, -guthaben.offen);
    if (betrag > hoechstens) throw new BankError(`Mehr als ${formatEuro(hoechstens)} lassen sich nicht verrechnen; der Rest bleibt offen.`);
    // Aufrechnen lässt sich erst, wenn es beide Forderungen gibt (§ 387 BGB)
    const fruehestens = [rechnung.issueDate, guthaben.issueDate].sort()[1]!;
    if (datum < fruehestens) throw new BankError(`Verrechnen geht frühestens am ${formatDate(fruehestens)}, dem Datum des jüngeren Belegs.`);
    const seite = (von: OffenerBeleg, mit: OffenerBeleg) => ({
      counterpartyName: `Verrechnet mit ${mit.number}`,
      purpose: `Verrechnung ${von.number} mit ${mit.number} vom ${formatDate(datum)}, ${von.kunde}`,
    });
    await bucheOhneBank(tx, actor, VERRECHNUNGSKONTO, { id, invoiceId: rechnung.id, datum }, { amount: betrag, ...seite(rechnung, guthaben) });
    await bucheOhneBank(
      tx,
      actor,
      VERRECHNUNGSKONTO,
      { id: gegenstueck(id), invoiceId: guthaben.id, datum },
      { amount: -betrag, ...seite(guthaben, rechnung) },
    );
  });
}

export interface Bauabzug {
  betrag: number;
  /** Letzte Zahlung des Kunden: Mit ihr behält er die Steuer ein; null, wenn noch keine erfasst ist */
  datum: string | null;
}

/**
 * 15 % der Gegenleistung, bei § 13b samt der Umsatzsteuer, die der Kunde schuldet (§ 48 Abs. 3 EStG, BMF-Schreiben vom 27.12.2002, Rz. 81).
 * Der Kunde behält sie bei jeder Zahlung ein, auf einen Sicherheitseinbehalt also erst, wenn er ihn auszahlt. Schon Erfasstes zählt mit.
 */
export async function bauabzugVorschlag({ id, kind, offen }: OffenerBeleg): Promise<Bauabzug | null> {
  if (kind !== "rechnung" || offen <= 0) return null;
  const { gross, taxTreatment } = schema.invoices;
  const [rechnung] = await db.select({ gross, taxTreatment }).from(schema.invoices).where(eq(schema.invoices.id, id));
  const schuldetKunde = rechnung!.taxTreatment === "bauleistung_13b";
  if (!schuldetKunde && !TAX_TREATMENTS[rechnung!.taxTreatment].vatPayable && rechnung!.taxTreatment !== "kleinunternehmer") return null;
  const plan = (await ratenplaeneFor([id])).get(id);
  const spaeter = plan?.einbehalt ? (einbehaltTeile(ratenStand(plan, offen), today()).spaeter?.betrag ?? 0) : 0;
  const zahlungen = (await invoicePaymentList(id)).filter((z) => !z.reversed);
  const einbehalten = (z: InvoicePayment) => z.ohneBank === BAUABZUGSTEUER;
  const erfasst = zahlungen.filter(einbehalten).reduce((summe, z) => summe + z.amount, 0);
  const betrag = Math.min(offen, bauabzugBetrag(rechnung!.gross - spaeter, schuldetKunde) - erfasst);
  if (betrag <= 0) return null;
  return { betrag, datum: zahlungen.findLast((z) => z.amount > 0 && !z.verrechnet && !einbehalten(z))?.date ?? null };
}

export async function bauabzugBuchen(actor: string, raw: z.input<typeof zahlungSchema>): Promise<void> {
  const input = zahlungSchema.parse(raw);
  if (input.datum > today()) throw new BankError("Das Datum liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    if (!(await beginne(tx, BAUABZUGSKONTO, input.id, [input.invoiceId]))) return;
    const beleg = await offenerBeleg(input.invoiceId, tx);
    if (beleg?.kind !== "rechnung" || beleg.offen <= 0) throw new BankError("Die Rechnung ist nicht offen.");
    if (input.betrag > beleg.offen) throw new BankError("Der Betrag ist höher als der offene Betrag der Rechnung.");
    await bucheOhneBank(tx, actor, BAUABZUGSKONTO, input, {
      amount: input.betrag,
      counterpartyName: `Bauabzugsteuer, ${beleg.kunde}`,
      purpose: `Vom Kunden für das Finanzamt einbehalten (§ 48 EStG): ${beleg.number} vom ${formatDate(input.datum)}`,
    });
  });
}

/** Nimmt eine Zahlung ohne Bank zurück: Zuordnung aufheben, Umsatz stornieren, bei einer Verrechnung auf beiden Seiten */
export async function zahlungZuruecknehmen(actor: string, allocationId: string, date = today()): Promise<void> {
  await withActor(actor, async (tx) => {
    const e = schema.bankManualEntries;
    const a = schema.allocations;
    const t = schema.bankTransactions;
    const [zahlung] = await tx
      .select({ entryId: e.id, konto: t.bankAccountId })
      .from(a)
      .innerJoin(t, eq(t.id, a.transactionId))
      .innerJoin(e, eq(e.transactionId, t.id))
      .where(eq(a.id, allocationId));
    if (!zahlung || !KONTEN_OHNE_BANK.includes(zahlung.konto)) throw new BankError("Diese Zahlung lässt sich nur in der Bank aufheben.");
    const eintraege = [zahlung.entryId, ...(zahlung.konto === VERRECHNUNGSKONTO ? [gegenstueck(zahlung.entryId)] : [])];
    const aufhebung = alias(a, "aufhebung");
    const zuordnungen = await tx
      .select({ id: a.id, transactionId: a.transactionId })
      .from(a)
      .innerJoin(e, eq(e.transactionId, a.transactionId))
      .where(
        and(inArray(e.id, eintraege), isNull(a.reversesId), notExists(tx.select({ id: aufhebung.id }).from(aufhebung).where(eq(aufhebung.reversesId, a.id)))),
      )
      .orderBy(a.createdAt);
    if (!zuordnungen.some((z) => z.id === allocationId)) throw new BankError("Die Zahlung ist schon zurückgenommen.");
    for (const { id } of zuordnungen) await reverseAllocationIn(tx, id, date);
    for (const { transactionId } of zuordnungen) await umsatzStornieren(actor, transactionId, tx);
  });
}

/** „Aufheben“ in der Bank: Verrechnung und Bauabzugsteuer gehen nur ganz zurück, auf beiden Seiten und samt ihrem Umsatz */
export async function zuordnungAufheben(actor: string, allocationId: string, date: string): Promise<void> {
  const { allocations: a, bankTransactions: t } = schema;
  const [zahlung] = await db.select({ konto: t.bankAccountId }).from(a).innerJoin(t, eq(t.id, a.transactionId)).where(eq(a.id, allocationId));
  const ganz = zahlung && KONTEN_NUR_AN_DER_RECHNUNG.includes(zahlung.konto);
  await (ganz ? zahlungZuruecknehmen : reverseAllocation)(actor, allocationId, date);
}
