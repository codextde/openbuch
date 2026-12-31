import { type Cents, inCents, zahltBelege } from "@haben/core";
import { desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { darlehenAuszahlungen } from "../../db/openbuch/posten.ts";
import { bewegungPruefen, ladePosten } from "../posten/index.ts";
import { BankError } from "./bank-error.ts";
import { erfasseBelegzahlungIn } from "./beleg-bezahlen.ts";

/*
 * Ein Beleg, den nicht das Konto des Betriebs bezahlt hat: Der Gesellschafter oder die Bank hat das Darlehen gleich an den Lieferanten
 * ausgezahlt, oder eine Anzahlung ohne Rechnung wird mit dem Beleg verrechnet. In der EÜR ist der Beleg an diesem Tag bezahlt (abgekürzter
 * Zahlungsweg, § 11 Abs. 2 Satz 1 EStG). Aufgehoben wird die Zahlung am Beleg.
 */

export const belegUeberSchema = z
  .object({
    postenId: z.uuid().optional(),
    loanId: z.uuid().optional(),
    documentId: z.uuid(),
    date: z.iso.date(),
    amount: inCents(z.number().int().min(1, "Der Betrag fehlt.").max(100_000_000_00)),
  })
  .refine((x) => (x.postenId === undefined) !== (x.loanId === undefined), "Genau ein Posten oder Darlehen.");

/** `vorher` prüft in derselben Transaktion */
export async function belegUeber(
  actor: string,
  eingabe: z.input<typeof belegUeberSchema>,
  heute: string,
  vorher?: (tx: Tx) => Promise<void>,
): Promise<{ id: string }> {
  const { postenId, loanId, documentId, date, amount } = belegUeberSchema.parse(eingabe);
  return withActor(actor, async (tx) => {
    await vorher?.(tx);
    if (postenId) {
      const posten = await ladePosten(tx, postenId);
      if (!zahltBelege(posten.art)) throw new BankError("Über diesen Posten lässt sich kein Beleg bezahlen.");
      await bewegungPruefen(tx, posten, "kapital", amount);
    }
    return erfasseBelegzahlungIn(tx, actor, { documentId, weg: "privat", date, amount }, heute, postenId ? { postenId } : { loanId: loanId! });
  });
}

export interface Direktauszahlung {
  id: string;
  datum: string;
  betrag: Cents;
  documentId: string;
  beleg: string;
}

/** Belege, die das Darlehen gleich beim Lieferanten bezahlt hat; aufgehobene fehlen */
export async function direktauszahlungen(loanId: string): Promise<Direktauszahlung[]> {
  const [d, b, doc] = [darlehenAuszahlungen, belegzahlungen, schema.documents];
  const zeilen = await db
    .select({
      id: b.id,
      datum: b.date,
      betrag: b.amount,
      documentId: b.documentId,
      lieferant: doc.supplierName,
      nummer: doc.invoiceNumber,
      datei: doc.filename,
    })
    .from(d)
    .innerJoin(b, eq(b.id, d.belegzahlungId))
    .innerJoin(doc, eq(doc.id, b.documentId))
    .where(sql`${eq(d.loanId, loanId)} and ${isNull(b.reversesId)} and not exists (select 1 from openbuch_belegzahlungen r where r.reverses_id = ${b.id})`)
    .orderBy(desc(b.date));
  return zeilen.map(({ lieferant, nummer, datei, betrag, ...z }) => ({
    ...z,
    betrag: -betrag,
    beleg: [lieferant, nummer].filter(Boolean).join(" · ") || datei,
  }));
}
