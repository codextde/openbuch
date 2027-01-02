import { type BareinnahmeAngabe, CASH_BOOKINGS, type CashBooking, type Cents, kaeuferAnzeige, type KassenSteuer } from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { schema, type Tx } from "../../../db/index.ts";
import { tageseinnahmen, tageseinnahmeZeilen } from "../../../db/openbuch/kasse.ts";
import { openBooks } from "../../buchhaltung/index.ts";
import { invoiceTotalsById, paymentProcedure } from "../../rechnungen/index.ts";
import { zahlungMitAusbuchung } from "../ausbuchung-anteile.ts";
import { assertNeverNegative, cashBalance, CashError, type CashEntry, createCashEntryIn, reverseCashEntryIn } from "../cash.ts";
import { type bareinnahmeKostenSchema, bareinnahmeKostenstellen, bookCashIncome } from "../cash-income.ts";
import { createCashInvoiceEntry, lockCashInvoice } from "../cash-invoice.ts";
import { lockCash } from "../cash-lock.ts";
import { bucheKassenArt } from "../kasse-arten.ts";
import { erstatteBar, pruefeErstattung } from "../kasse-erstattung.ts";
import { tageseinnahmeGilt } from "../tageseinnahme-lesen.ts";
import { pruefeRechnungFrei } from "./ladenkasse-pflicht.ts";

export { laufendeLadenkasse } from "./ladenkasse-pflicht.ts";
export { bareinnahmeKostenSchema, bareinnahmeSteuerSchema } from "../cash-income.ts";
export { nebenDerKasseText, nebenDerLadenkasse } from "./neben-der-ladenkasse.ts";

/*
 * Was die Ladenkasse ins Kassenbuch schreibt, als `ladenbuch` öffentlich: ihren Tagesabschluss als Tageseinnahme und bar bezahlte Rechnungen. Verkauft
 * und signiert ist dann schon; scheitert die Buchung, bleibt der Abschluss gültig und lässt sich später buchen.
 */

export interface Ladenkassentag {
  datum: string;
  zNummer: number;
  kasse: string;
  kassenId: string;
  /** Umsatz je Steuer, Stornos abgezogen; an einem Tag mit mehr Stornos als Verkäufen negativ */
  umsaetze: readonly { steuer: BareinnahmeAngabe; betrag: Cents }[];
  karten: readonly { anbieter: string; betrag: Cents }[];
  /** Betrag aus Sicht der Kasse: Was sie verlässt, ist negativ */
  bewegungen: readonly { art: CashBooking; betrag: Cents }[];
  /** Bargeld in der Kasse nach dem Abschluss, wenn jemand gezählt hat */
  gezaehlt: Cents | null;
}

/** Storniert jemand eine Bewegung erst am nächsten Tag, kommt ihr Geld auf dem umgekehrten Weg zurück */
const GEGENSTUECK: Record<CashBooking, CashBooking> = { einlage: "entnahme", entnahme: "einlage", abhebung: "einzahlung", einzahlung: "abhebung" };
const bewegungZu = ({ art, betrag }: Ladenkassentag["bewegungen"][number]) => ({
  kind: Math.sign(betrag) === CASH_BOOKINGS[art].sign ? art : GEGENSTUECK[art],
  amount: Math.abs(betrag),
});

/** Eine Zeile im Kassenbuch je Steuersatz, Kartenanbieter und Bewegung, zusammen eine Tageseinnahme */
export async function bucheLadenkassentag(tx: Tx, actor: string, tag: Ladenkassentag, today: string): Promise<{ id: string }> {
  await lockCash(tx);
  const books = await openBooks(tx);
  const kostenstellen = await bareinnahmeKostenstellen(tx, books, {}, "Ladenkasse");
  const gemeinsam = { date: tag.datum, text: `Ladenkasse ${tag.kasse} · Abschluss ${tag.zNummer}` };
  const gebucht: { row: CashEntry; anbieter: string }[] = [];
  for (const { steuer, betrag } of tag.umsaetze.filter((u) => u.betrag !== 0))
    gebucht.push({ row: await bookCashIncome(tx, books, { ...gemeinsam, amount: betrag, angabe: steuer, kostenstellen, lautBeleg: true }), anbieter: "" });
  for (const { anbieter, betrag } of tag.karten.filter((k) => k.betrag !== 0))
    gebucht.push({
      row: await bucheKassenArt(tx, books, { date: tag.datum, kind: "karte", amount: -betrag, text: `${anbieter} · ${gemeinsam.text}` }),
      anbieter,
    });
  for (const bewegung of tag.bewegungen.filter((b) => b.betrag !== 0))
    gebucht.push({ row: await createCashEntryIn(tx, { ...gemeinsam, ...bewegungZu(bewegung) }, today), anbieter: "" });
  await assertNeverNegative(tx, tag.datum, 0);
  const [row] = await tx
    .insert(tageseinnahmen)
    .values({
      date: tag.datum,
      zNummer: tag.zNummer,
      kasse: tag.kasse,
      kassenId: tag.kassenId,
      // Das Kassenbuch hält auch Bargeld, das nicht in der Ladenkasse liegt: Sein Bestand ist mit dem gezählten nicht vergleichbar
      gezaehlt: null,
      bestand: await cashBalance(tx, tag.datum),
      createdBy: actor,
    })
    .returning({ id: tageseinnahmen.id });
  const id = row!.id;
  if (gebucht.length > 0)
    await tx.insert(tageseinnahmeZeilen).values(gebucht.map((g) => ({ cashEntryId: g.row.id, tageseinnahmeId: id, anbieter: g.anbieter })));
  return { id };
}

/** Überschuss beim Zählen, den die Ladenkasse schon signiert hat: Bareinnahme mit der Steuer, die der Inhaber wählt */
export async function bucheKassenueberschuss(
  tx: Tx,
  {
    datum,
    betrag,
    text,
    steuer,
    ...kosten
  }: { datum: string; betrag: Cents; text: string; steuer: BareinnahmeAngabe } & z.infer<typeof bareinnahmeKostenSchema>,
): Promise<CashEntry> {
  await lockCash(tx);
  const books = await openBooks(tx);
  const kostenstellen = await bareinnahmeKostenstellen(tx, books, kosten, "Kassendifferenz");
  return bookCashIncome(tx, books, { date: datum, amount: betrag, text, angabe: steuer, kostenstellen });
}

/** Gilt die Tageseinnahme noch, oder hat sie jemand im Kassenbuch storniert? */
export async function tageseinnahmeGebucht(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: tageseinnahmen.id })
    .from(tageseinnahmen)
    .where(and(eq(tageseinnahmen.id, id), tageseinnahmeGilt));
  return Boolean(row);
}

/** Zahlung einer Rechnung, wie die Ladenkasse sie aufzeichnet */
export interface RechnungAnDerKasse {
  nummer: string;
  kunde: string;
  anteile: { steuer: KassenSteuer; betrag: Cents }[];
}

const SATZ: Record<number, KassenSteuer> = { 1900: "voll", 700: "ermaessigt", 0: "nullsatz" };
const ABGELEHNT = "Lass sie überweisen.";

/**
 * Prüft, dass sich die Rechnung an der Ladenkasse bar bezahlen lässt, und teilt den Betrag auf. Bei Sollversteuerung ist
 * die Zahlung umsatzsteuerlich neutral; bei Istversteuerung entsteht die Steuer jetzt und gehört auf den Satz der Rechnung
 * (DSFinV-K 2.4, Anlage 2 und Beispiele 01).
 */
export async function rechnungAnDerKasse(tx: Tx, invoiceId: string, betrag: Cents, datum: string): Promise<RechnungAnDerKasse> {
  await lockCash(tx);
  const { invoice } = await lockCashInvoice(tx, { invoiceId, date: datum, amount: betrag, text: "", nachtrag: "", skonto: false });
  return aufgeteilt(tx, invoice, betrag, datum, async () => {
    const totals = (await invoiceTotalsById([invoiceId], tx)).get(invoiceId)!;
    return (await zahlungMitAusbuchung(tx, invoiceId, totals, betrag)).shares;
  });
}

/** Geld bar zurück auf eine Stornorechnung oder Korrektur: geprüft wie im Kassenbuch, aufgeteilt wie eine Zahlung, mit Minus */
export async function erstattungAnDerKasse(tx: Tx, invoiceId: string, betrag: Cents, datum: string): Promise<RechnungAnDerKasse> {
  const { target } = await pruefeErstattung(tx, { invoiceId, date: datum, amount: betrag, offen: undefined });
  const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  return aufgeteilt(tx, invoice!, -betrag, datum, () => Promise.resolve(target.taxShares ?? []));
}

async function aufgeteilt(
  tx: Tx,
  invoice: typeof schema.invoices.$inferSelect,
  betrag: Cents,
  datum: string,
  ladeAnteile: () => Promise<readonly { rate: number; base: Cents; tax: Cents }[]>,
): Promise<RechnungAnDerKasse> {
  await pruefeRechnungFrei(tx, invoice.id, invoice.number!);
  const angaben = { nummer: invoice.number!, kunde: kaeuferAnzeige(invoice.buyer) };
  const leistung = invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate;
  if (invoice.variant === "abschlag" || leistung > datum)
    throw new CashError(`Rechnung ${invoice.number} ist eine Anzahlung. Anzahlungen kann die Ladenkasse noch nicht aufzeichnen. ${ABGELEHNT}`);
  if (!["regulaer", "kleinunternehmer", "steuerfrei"].includes(invoice.taxTreatment))
    throw new CashError(`Rechnung ${invoice.number} hat eine Steuer, die die Ladenkasse nicht aufzeichnen kann. ${ABGELEHNT}`);
  const { versteuerung } = await paymentProcedure(invoice, tx);
  if (versteuerung === "soll") return { ...angaben, anteile: [{ steuer: "nicht_steuerbar", betrag }] };
  if (invoice.taxTreatment !== "regulaer") return { ...angaben, anteile: [{ steuer: invoice.taxTreatment as "kleinunternehmer" | "steuerfrei", betrag }] };
  const anteile = (await ladeAnteile()).filter((s) => s.base + s.tax !== 0).map((s) => ({ steuer: SATZ[s.rate], betrag: s.base + s.tax }));
  if (anteile.some((a) => !a.steuer) || anteile.reduce((summe, a) => summe + a.betrag, 0) !== betrag)
    throw new CashError(`Rechnung ${invoice.number} hat einen Steuersatz, den die Ladenkasse nicht kennt. ${ABGELEHNT}`);
  return { ...angaben, anteile: anteile as RechnungAnDerKasse["anteile"] };
}

/** Bucht die Zahlung einer Rechnung, die die Ladenkasse schon signiert hat */
export const bucheRechnungszahlung = (tx: Tx, input: { invoiceId: string; betrag: Cents; datum: string; text: string }, today: string): Promise<CashEntry> =>
  createCashInvoiceEntry(tx, { invoiceId: input.invoiceId, date: input.datum, amount: input.betrag, text: input.text }, today);

/** Bucht eine Erstattung, die die Ladenkasse schon signiert hat */
export const bucheRechnungserstattung = (tx: Tx, input: { invoiceId: string; betrag: Cents; datum: string; text: string }, today: string): Promise<CashEntry> =>
  erstatteBar(tx, { invoiceId: input.invoiceId, date: input.datum, amount: input.betrag, text: input.text }, today);

/** Nimmt die Zahlung nach einem Storno an der Ladenkasse zurück */
export async function storniereRechnungszahlung(tx: Tx, cashEntryId: string, datum: string, grund: string): Promise<CashEntry> {
  await lockCash(tx);
  const row = await reverseCashEntryIn(tx, cashEntryId, datum, { grund, ausLadenkasse: true });
  await assertNeverNegative(tx, row.date, 0);
  return row;
}

/** Ob eine Zeile des Kassenbuchs noch gilt */
export async function kassenzeileGilt(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx.execute<{ gilt: boolean }>(sql`select not exists (select 1 from cash_entries where reverses_id = ${id}) as gilt`);
  return row?.gilt ?? false;
}
