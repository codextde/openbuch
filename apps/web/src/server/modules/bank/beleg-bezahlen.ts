import { belegZahlungPosting, type Cents, documentOpen, formatEuro, inCents, type Kontenrahmen, reverseManualPosting } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { reiseAuslagen } from "../../db/openbuch/reisen.ts";
import { openBooks, post, reverseLinesIn } from "../buchhaltung/index.ts";
import { gbrPartnerForPosting, gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { ausfuehrungMitFreigabe, freigabeNachziehen, parkart } from "../umsatzsteuer/index.ts";
import { angezeigterRest, assertAngezeigterRest } from "./allocation.ts";
import { openItems } from "./offene-posten.ts";
import { BankError } from "./bank-error.ts";
import { anlagenUnter, barBezahlt, barzahlungStornieren } from "./barzahlung.ts";
import { direktauszahlungAufhebbar, type Geldgeber, sperreGeldgeber, vermerkeGeldgeber } from "./beleg-geldgeber.ts";
import { type CashEntry, kassenbestandProblem, nextNumber } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";
import { assertNotCancelled } from "./payment-booking.ts";
import { settledOn } from "./settled-amounts.ts";
import { insertCashEntry } from "./settlement-store.ts";
import { bookWriteOff, reverseWriteOffRow } from "./write-offs.ts";

/*
 * Ein Beleg auf Rechnung, später bar aus der Kasse oder privat bezahlt, auch in Teilen und gemischt mit der Bank.
 * Gebucht wird wie bei der Zahlung über die Bank, nur mit Kasse oder Privateinlage: Verbindlichkeiten an 1000/1600 bzw.
 * 1890/2180, am Tag der Zahlung. Der Abfluss in der EÜR ist damit dieser Tag (§ 11 Abs. 2 Satz 1 EStG), die Vorsteuer
 * bleibt im Monat des Belegs (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Herkunft im Journal ist „belegzahlung“ mit dem Beleg.
 */

const b = belegzahlungen;

export const belegzahlungSchema = z.object({
  documentId: z.uuid(),
  weg: z.enum(["kasse", "privat"]),
  date: z.iso.date(),
  /** Cent, immer positiv: Geld geht hinaus */
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000_00)),
  /** Rest als erhaltenes Skonto ausbuchen */
  skonto: z.boolean().default(false),
  /** Offener Betrag, den das Formular zeigt; ist er jetzt ein anderer, wird nichts gebucht */
  offen: angezeigterRest,
  partnerNumber: gbrPartnerNumberSchema.optional(),
});

export type BelegzahlungInput = z.input<typeof belegzahlungSchema>;

/** Warum sich eine Zahlung zu diesem Beleg so nicht erfassen lässt; null = geht */
async function hindernis(q: Db | Tx, doc: typeof schema.documents.$inferSelect): Promise<string | null> {
  if (doc.status !== "gebucht") return "Der Beleg muss erst gebucht sein.";
  if (doc.payment !== "bank") return "Der Beleg ist schon als bar oder privat bezahlt gebucht.";
  if (doc.gross <= 0) return "Eine Gutschrift bekommst du über die Bank erstattet oder verrechnest sie.";
  if (doc.currency !== "EUR") return "Belege in Fremdwährung ordnest du im Bankabgleich zu: Erst die Abbuchung nennt den Betrag in Euro.";
  // Ohne Freigabe zur Ausführung zieht nur der Bankabgleich die geparkte Steuer mit der Zahlung um (umsatzsteuer/vorsteuer-freigabe.ts)
  if ((await parkart(q as Tx, doc.id)) && (await ausfuehrungMitFreigabe(q as Tx, doc.id)) === null)
    return "Das Jahr der Leistung ist abgeschlossen; die Vorsteuer hängt an der Zahlung. Ordne sie im Bankabgleich zu.";
  return null;
}

/** Bucht die Zahlung; Kasse und Beleg sind gesperrt, bevor der offene Betrag gelesen wird. `vorher` prüft in derselben Transaktion */
export const erfasseBelegzahlung = (actor: string, input: BelegzahlungInput, heute: string, vorher?: (tx: Tx) => Promise<void>): Promise<{ id: string }> =>
  withActor(actor, async (tx) => {
    await vorher?.(tx);
    return erfasseBelegzahlungIn(tx, actor, input, heute);
  });

/** Wie erfasseBelegzahlung, in einer laufenden Transaktion; mit `geldgeber` hat ihn ein sonstiger Posten oder ein Darlehen bezahlt, nicht `weg` */
export async function erfasseBelegzahlungIn(tx: Tx, actor: string, input: BelegzahlungInput, heute: string, geldgeber?: Geldgeber): Promise<{ id: string }> {
  const { documentId, weg: gewaehlt, date, amount, skonto, offen, partnerNumber } = belegzahlungSchema.parse(input);
  const weg = geldgeber ? ("postenId" in geldgeber ? "posten" : "darlehen") : gewaehlt;
  if (date > heute) throw new BankError("Das Datum liegt in der Zukunft.");
  if (weg === "kasse") await lockCash(tx);
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");
  if (!doc) throw new BankError("Beleg nicht gefunden.");
  await assertNotCancelled(tx, doc.id);
  const problem = await hindernis(tx, doc);
  if (problem) throw new BankError(problem);
  if (doc.documentDate && date < doc.documentDate) throw new BankError("Die Zahlung liegt vor dem Belegdatum.");
  const open: Cents = -documentOpen(doc.gross, await settledOn(tx, "document_id", doc.id));
  assertAngezeigterRest(open, offen);
  if (open <= 0) throw new BankError("Der Beleg ist nicht mehr offen.");
  if (amount > open) throw new BankError(`Der Beleg ist nur noch über ${formatEuro(open)} offen.`);
  if (skonto && amount === open) throw new BankError("Es bleibt kein Rest, der als Skonto auszubuchen wäre.");
  const kassenproblem = weg === "kasse" ? await kassenbestandProblem(tx, date, -amount) : null;
  if (kassenproblem) throw new BankError(kassenproblem);

  const books = await openBooks(tx);
  const name = [doc.supplierName, doc.invoiceNumber].filter(Boolean).join(" · ") || doc.filename;
  const geber = geldgeber ? await sperreGeldgeber(tx, geldgeber, books.kontenrahmen, { date, amount }) : null;
  const wie = geber ? geber.text : weg === "kasse" ? "Bar bezahlt" : "Privat bezahlt";
  const journalEntryId = await post(tx, books, {
    date,
    description: `${wie}: Beleg ${doc.invoiceNumber || doc.filename} · ${doc.supplierName}`,
    sourceType: "belegzahlung",
    sourceId: doc.id,
    gbrPartnerNumber: await gbrPartnerForPosting(tx, books.rechtsform === "gbr" && weg === "privat", partnerNumber),
    lines: geber ? geber.lines : belegZahlungPosting(amount, gewaehlt, books.kontenrahmen, books.rechtsform),
  });
  const cashEntryId = weg === "kasse" ? await kassenzeile(tx, { date, amount: -amount, text: name, journalEntryId }) : null;
  const [row] = await tx
    .insert(b)
    .values({ documentId: doc.id, weg, date, amount: -amount, journalEntryId, cashEntryId, createdBy: actor })
    .returning({ id: b.id });
  if (geldgeber) await vermerkeGeldgeber(tx, geldgeber, row!.id);
  // Steuer, die auf die Leistung wartet, ist mit der Zahlung zu ziehen, wenn die Rechnung da ist (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3, § 13b Abs. 4 Satz 2 UStG)
  await freigabeNachziehen(tx, doc.id, books, date);
  if (skonto) await bookWriteOff(tx, books, { kind: "skontoErhalten", documentId: doc.id, date, amount: amount - open, ...(cashEntryId && { cashEntryId }) });
  return row!;
}

async function kassenzeile(tx: Tx, zeile: { date: string; amount: Cents; text: string; journalEntryId: string; reversesId?: string }): Promise<string> {
  const [row] = await insertCashEntry(tx, { ...zeile, number: await nextNumber(tx), kind: "beleg" });
  return row!.id;
}

/**
 * Hebt eine erfasste Zahlung per Gegenbuchung auf (GoBD Rz. 107 ff.): heute, nie vor der Zahlung; der Beleg ist danach
 * wieder offen. Ein mit ihr ausgebuchtes Skonto geht mit zurück.
 */
export async function storniereBelegzahlung(actor: string, id: string, heute: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [reise] = await tx.select({ id: reiseAuslagen.reiseId }).from(reiseAuslagen).where(eq(reiseAuslagen.belegzahlungId, id));
    if (reise) throw new BankError("Diese Auslage gehört zu einer Reise. Storniere die Reise, dann ist der Beleg wieder offen.");
    await storniereBelegzahlungIn(tx, actor, id, heute);
  });
}

/** Wie storniereBelegzahlung, in einer laufenden Transaktion; auch für Auslagen einer Reise */
export async function storniereBelegzahlungIn(tx: Tx, actor: string, id: string, heute: string): Promise<void> {
  await lockCash(tx);
  const [zahlung] = await tx.select().from(b).where(eq(b.id, id));
  if (!zahlung || zahlung.reversesId) throw new BankError("Zahlung nicht gefunden.");
  await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, zahlung.documentId)).for("update");
  const [schon] = await tx.select({ id: b.id }).from(b).where(eq(b.reversesId, id));
  if (schon) throw new BankError("Die Zahlung ist schon storniert.");
  const date = heute < zahlung.date ? zahlung.date : heute;
  if (zahlung.weg === "darlehen") await direktauszahlungAufhebbar(tx, id, date, -zahlung.amount);
  await skontoZurueck(tx, zahlung, date);
  const [original] = await tx.select().from(schema.journalEntries).where(eq(schema.journalEntries.id, zahlung.journalEntryId));
  const books = await openBooks(tx);
  if (original!.kontenrahmen !== books.kontenrahmen) {
    throw new BankError(
      `Die Zahlung ist im Kontenrahmen ${original!.kontenrahmen} gebucht, eingestellt ist jetzt ${books.kontenrahmen}. Stornieren geht nach dem Wechsel nicht mehr.`,
    );
  }
  const journalEntryId = await post(tx, books, {
    date,
    description: `Storno: ${original!.description}`,
    sourceType: "belegzahlung",
    sourceId: zahlung.documentId,
    reversesId: original!.id,
    lines:
      zahlung.weg === "posten" || zahlung.weg === "darlehen"
        ? await gegenzeilen(tx, original!, books.kontenrahmen)
        : reverseManualPosting(belegZahlungPosting(-zahlung.amount, zahlung.weg, books.kontenrahmen, books.rechtsform)),
  });
  const cashEntryId = zahlung.cashEntryId ? await kassenStorno(tx, zahlung.cashEntryId, date, journalEntryId) : null;
  await barzahlungStornieren(tx, books, zahlung, date);
  await tx.insert(b).values({
    documentId: zahlung.documentId,
    weg: zahlung.weg,
    date,
    amount: -zahlung.amount,
    journalEntryId,
    cashEntryId,
    reversesId: zahlung.id,
    createdBy: actor,
  });
  await freigabeNachziehen(tx, zahlung.documentId, books, date);
}

/** Zahlung über Posten oder Darlehen: Das Konto steht dort, also die gebuchten Zeilen umdrehen */
async function gegenzeilen(tx: Tx, entry: typeof schema.journalEntries.$inferSelect, kontenrahmen: Kontenrahmen) {
  const l = schema.journalLines;
  const lines = await tx.select({ account: l.account, debit: l.debit, credit: l.credit }).from(l).where(eq(l.entryId, entry.id));
  return reverseLinesIn(
    entry.kontenrahmen as Kontenrahmen,
    kontenrahmen,
    lines.map((line) => ({ ...line, taxCode: null })),
  );
}

/** Das Skonto, das mit dieser Zahlung in derselben Transaktion ausgebucht wurde */
async function skontoZurueck(tx: Tx, zahlung: typeof belegzahlungen.$inferSelect, date: string): Promise<void> {
  const w = schema.writeOffs;
  const rows = await tx
    .select()
    .from(w)
    .where(
      and(
        eq(w.documentId, zahlung.documentId),
        eq(w.kind, "skontoErhalten"),
        isNull(w.reversesId),
        sql`${w.createdAt} = (select created_at from openbuch_belegzahlungen where id = ${zahlung.id})`,
      ),
    );
  for (const row of rows) await reverseWriteOffRow(tx, row, date);
}

async function kassenStorno(tx: Tx, cashEntryId: string, date: string, journalEntryId: string): Promise<string> {
  const [zeile] = await tx.select().from(schema.cashEntries).where(eq(schema.cashEntries.id, cashEntryId));
  const problem = await kassenbestandProblem(tx, date, -zeile!.amount);
  if (problem) throw new BankError(problem);
  return kassenzeile(tx, { date, amount: -zeile!.amount, text: `Storno Nr. ${zeile!.number}: ${zeile!.text}`, journalEntryId, reversesId: cashEntryId });
}

/** Die erfasste Zahlung zu einer Zeile im Kassenbuch: Sie wird am Beleg storniert, nicht an der Zeile */
export async function belegzahlungZurKassenzeile(cashEntryId: CashEntry["id"], q: Db | Tx = db): Promise<string | null> {
  const [row] = await q
    .select({ id: b.id })
    .from(b)
    .where(and(eq(b.cashEntryId, cashEntryId), isNull(b.reversesId)));
  return row?.id ?? null;
}

/** Was am Beleg offen ist und ob sich eine Zahlung von Hand erfassen lässt; null, wenn nicht */
export async function belegzahlungMoeglich(documentId: string, q: Db | Tx = db): Promise<{ offen: Cents } | null> {
  const [doc] = await q.select().from(schema.documents).where(eq(schema.documents.id, documentId));
  if (!doc || (await hindernis(q, doc))) return null;
  const c = schema.documentCancellations;
  const [storno] = await q.select({ id: c.id }).from(c).where(eq(c.documentId, documentId));
  if (storno) return null;
  const offen = -documentOpen(doc.gross, await settledOn(q, "document_id", documentId));
  return offen > 0 ? { offen } : null;
}

export interface BarBezahlbar {
  id: string;
  supplierName: string;
  number: string;
  date: string;
  offen: Cents;
  /** Schon aus der Kasse gezahlt, und ob der Beleg ein Anlagegut ist: für den Hinweis zu Barzahlungen über 10.000 € */
  bar: { datum: string; betrag: Cents }[];
  anlage: boolean;
}

/** Offene Belege in Euro für die Auswahl in der Kasse; was dort nicht geht, lehnt erfasseBelegzahlung mit Grund ab */
export async function barBezahlbareBelege(posten = openItems()): Promise<BarBezahlbar[]> {
  const offene = (await posten).filter((i) => i.type === "document" && i.currency === "EUR" && i.open < 0);
  const ids = offene.map((i) => i.id);
  const [bar, anlagen] = await Promise.all([barBezahlt(ids), anlagenUnter(db, ids)]);
  return offene
    .map((i) => ({
      ...{ id: i.id, supplierName: i.partyName, number: i.number, date: i.date, offen: -i.open },
      ...{ bar: bar.get(i.id) ?? [], anlage: anlagen.has(i.id) },
    }))
    .sort((x, y) => x.date.localeCompare(y.date));
}
