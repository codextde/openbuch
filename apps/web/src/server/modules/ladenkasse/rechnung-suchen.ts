import { type Cents, inCents } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../db/index.ts";
import { cashInvoiceCandidates, offeneErstattungen } from "../bank/index.ts";
import { LadenkasseError } from "./fehler.ts";

/*
 * Die Rechnung, die ein Kunde an der Kasse bar bezahlt oder erstattet bekommt. Eine Liste sieht der Kassierer nicht, und weil
 * Rechnungsnummern fortlaufen, reicht die Nummer allein nicht: Name und offener Betrag kommen nur zu Nummer und Betrag, also
 * zu einer Rechnung, die er vor sich hat.
 */

export const rechnungSucheSchema = z.object({
  nummer: z.string().trim().min(1, "Trag die Nummer ein, die auf der Rechnung steht.").max(50),
  betrag: inCents(z.number().int().min(1, "Trag den Betrag ein, der auf der Rechnung steht.")),
});

export interface Kassenrechnung {
  id: string;
  nummer: string;
  kunde: string;
  offen: Cents;
  /** Stornorechnung oder Korrektur: Das Geld geht an den Kunden zurück */
  auszahlen: boolean;
}

export async function sucheRechnung(input: z.input<typeof rechnungSucheSchema>): Promise<Kassenrechnung> {
  const { nummer, betrag } = rechnungSucheSchema.parse(input);
  const gleich = (r: { number: string }) => r.number.toLowerCase() === nummer.toLowerCase();
  const [zahlung, erstattung] = [(await cashInvoiceCandidates()).find(gleich), (await offeneErstattungen()).find(gleich)];
  const offen = zahlung ? zahlung.open : erstattung?.offen;
  const treffer = zahlung ?? erstattung;
  const [row] = treffer ? await db.select({ gross: schema.invoices.gross }).from(schema.invoices).where(eq(schema.invoices.id, treffer.id)) : [];
  if (!treffer || offen === undefined || (betrag !== offen && betrag !== Math.abs(row?.gross ?? 0)))
    throw new LadenkasseError(`Zu „${nummer}“ mit diesem Betrag gibt es keine offene Rechnung. Nimm beides von der Rechnung des Kunden.`);
  return { id: treffer.id, nummer: treffer.number, kunde: treffer.customer, offen, auszahlen: !zahlung };
}
