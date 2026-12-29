import { addDays, documentOpen, inCents, umsaetzeZumFremdbeleg } from "@haben/core";
import { and, desc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { allocateIn, allocateWithRestIn, listAccounts, listTransactions } from "../bank/index.ts";
import { gbrPartnerNumberSchema, loadCompany, rateForMonth } from "../stammdaten/index.ts";
import { bookDocumentIn } from "./beleg-buchen.ts";
import { DocumentError } from "./document-error.ts";

/*
 * Beleg in Fremdwährung und seine Abbuchung in Euro. Umgerechnet wird der Beleg mit dem Umsatzsteuer-Umrechnungskurs des
 * Monats (§ 16 Abs. 6 Satz 1 UStG), der Unterschied zum Betrag der Bank ist eine Kursdifferenz. Den Kurs der Bank darf nur
 * übernehmen, wem das Finanzamt den Tageskurs gestattet hat (Satz 3).
 */

const TAGE = 10;

export const fremdbelegSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Gesamtbetrag laut Beleg in der Fremdwährung */
  original: inCents(z.number().int().positive()),
  documentDate: z.iso.date(),
  /** Kurs am Beleg, wenn schon einer da ist */
  exchangeRate: z.string().max(20).nullable(),
});

/** Kurs des Monats; ist er noch nicht veröffentlicht, der letzte davor, nur um die Abbuchung zu finden */
async function vergleichskurs(currency: string, tag: string): Promise<string | null> {
  const monat = tag.slice(0, 7);
  const genau = await rateForMonth(currency, monat);
  if (genau) return genau.rate;
  const e = schema.exchangeRates;
  const [davor] = await db
    .select({ rate: e.rate })
    .from(e)
    .where(and(eq(e.currency, currency), lte(e.month, monat)))
    .orderBy(desc(e.month))
    .limit(1);
  return davor?.rate ?? null;
}

export async function abbuchungenZumFremdbeleg({ currency, original, documentDate, exchangeRate }: z.infer<typeof fremdbelegSchema>) {
  const kurs = exchangeRate ?? (await vergleichskurs(currency, documentDate));
  const { tageskurs } = await loadCompany();
  if (!kurs) return { treffer: [], tageskurs };
  const konten = (await listAccounts()).filter((k) => k.purpose !== "privat");
  const namen = new Map(konten.map((k) => [k.id, k.name]));
  const umsaetze = await listTransactions([...namen.keys()], "offen", {
    text: "",
    richtung: "abgang",
    von: addDays(documentDate, -TAGE),
    bis: addDays(documentDate, TAGE),
  });
  const ganzOffene = umsaetze.filter((u) => u.open === u.amount && !u.duplicatePending && u.currency === "EUR");
  const treffer = umsaetzeZumFremdbeleg({ original, kurs, datum: documentDate }, ganzOffene).slice(0, 3);
  return {
    tageskurs,
    treffer: treffer.map(({ umsatz, ...rest }) => ({
      ...rest,
      umsatz: {
        id: umsatz.id,
        bookingDate: umsatz.bookingDate,
        amount: umsatz.amount,
        counterpartyName: umsatz.counterpartyName,
        kontoId: umsatz.bankAccountId,
        konto: namen.get(umsatz.bankAccountId)!,
        privat: false,
      },
    })),
  };
}

export const fremdbelegBuchenSchema = z.object({
  id: z.uuid(),
  version: z.iso.datetime(),
  transactionId: z.uuid(),
  gbrPartnerNumber: gbrPartnerNumberSchema.optional(),
});

/** Bucht den Beleg mit seinem Kurs, ordnet die ganze Abbuchung zu und bucht den Unterschied als Kursdifferenz; alles oder nichts */
export async function bucheFremdbelegMitUmsatz(
  actor: string,
  { id, version, transactionId, gbrPartnerNumber }: z.infer<typeof fremdbelegBuchenSchema>,
): Promise<void> {
  await withActor(actor, async (tx) => {
    const t = schema.bankTransactions;
    // Sperren wie bei jeder Zuordnung: erst der Umsatz, dann der Beleg
    const [umsatz] = await tx.select({ amount: t.amount }).from(t).where(eq(t.id, transactionId)).for("update");
    if (!umsatz) throw new DocumentError("Umsatz nicht gefunden.");
    await bookDocumentIn(tx, id, { version, ...(gbrPartnerNumber === undefined ? {} : { gbrPartnerNumber }) });
    const [doc] = await tx.select({ status: schema.documents.status, gross: schema.documents.gross }).from(schema.documents).where(eq(schema.documents.id, id));
    if (doc?.status !== "gebucht") {
      throw new DocumentError(
        "Der Umrechnungskurs des Monats ist noch nicht veröffentlicht. Buche den Beleg ohne Umsatz; er wartet dann auf den Kurs, und du ordnest ihn danach zu.",
      );
    }
    const offen = documentOpen(doc.gross, 0);
    if (offen === umsatz.amount) return allocateIn(tx, { kind: "document", transactionId, documentId: id, amount: offen, offen: umsatz.amount });
    await allocateWithRestIn(tx, { transactionId, offen: umsatz.amount, target: { kind: "document", documentId: id }, rest: "kursdifferenz" });
  });
}
