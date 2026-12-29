import { and, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { Document } from "./documents.ts";
import type { SupplierSuggestion } from "./lieferantenvorschlag.ts";
import { knownInvoiceNumber } from "./own-invoice.ts";

/*
 * Eigene Ausgangsrechnung, die als Beleg hereinkam (BE-042): Übernommen wird sie auf demselben Weg wie eine erhaltene
 * Gutschrift (gutschrift-uebernehmen.ts); der Kunde ist der Empfänger, den der Beleg nennt.
 */

const text = (wert: unknown) => (typeof wert === "string" ? wert.trim() : "");

/** Empfänger laut E-Rechnung (BG-7) oder KI-Auslesung; die KI liest keine Anschrift des Empfängers */
export function empfaengerDerEigenen(extraction: Document["extraction"]): SupplierSuggestion["contact"] {
  const kaeufer = (extraction?.buyer ?? {}) as Record<string, unknown>;
  const felder = {
    name: text(kaeufer.name) || text(extraction?.empfaenger),
    ustId: (text(kaeufer.vatId) || text(extraction?.empfaengerUstId)).replace(/\s/g, "").toUpperCase(),
    strasse: text(kaeufer.street),
    plz: text(kaeufer.postalCode),
    ort: text(kaeufer.city),
    land: text(kaeufer.country).toUpperCase(),
    email: text(kaeufer.email),
  };
  return Object.fromEntries(Object.entries(felder).filter(([, wert]) => wert !== ""));
}

/** Die Rechnung steht schon unter Rechnungen: gleiche Nummer, Währung und gleicher Betrag, nur eine andere Datei */
export async function vorhandeneRechnung(doc: Document): Promise<string | null> {
  const zeilen = await db.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, doc.id));
  const brutto = zeilen.reduce((summe, z) => summe + (z.originalNet ?? z.net) + (z.originalTax ?? z.tax), 0);
  const nummer = await knownInvoiceNumber(doc.invoiceNumber, brutto, doc.currency);
  if (!nummer) return null;
  const [rechnung] = await db
    .select({ id: schema.invoices.id })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.number, nummer), eq(schema.invoices.status, "final")));
  return rechnung?.id ?? null;
}
