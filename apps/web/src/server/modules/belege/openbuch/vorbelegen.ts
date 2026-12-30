import { and, eq, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { documentNotCancelled } from "../../../db/document-cancelled.ts";
import { db, schema } from "../../../db/index.ts";
import { nummerZumVergleich } from "../vergleichswerte.ts";

/* Angaben aus einer Quelle, die die Rechnung schon kennt, etwa Amazon Business */

const { documents } = schema;

export interface Vorbelegung {
  supplierContactId: string | null;
  supplierName: string;
  invoiceNumber: string;
  documentDate: string;
}

/** Füllt nur, was am ungebuchten Beleg noch leer ist: Was auf der Rechnung selbst gelesen wurde, gilt */
export async function leereAngabenFuellen(actor: string, id: string, angaben: Vorbelegung): Promise<void> {
  await withActor(actor, async (tx) => {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, id)).for("update");
    if (!doc || doc.lockedAt || doc.status !== "neu" || doc.abgelegtAm) return;
    await tx
      .update(documents)
      .set({
        supplierContactId: doc.supplierContactId ?? angaben.supplierContactId,
        supplierName: doc.supplierName.trim() || angaben.supplierName,
        invoiceNumber: doc.invoiceNumber.trim() || angaben.invoiceNumber,
        documentDate: doc.documentDate ?? angaben.documentDate,
        updatedAt: new Date(),
      })
      .where(eq(documents.id, id));
  });
}

/** Der jüngste nicht stornierte Beleg mit dieser Rechnungsnummer, gleich von welchem Lieferanten */
export async function belegMitRechnungsnummer(nummer: string): Promise<string | null> {
  const gesucht = nummerZumVergleich(sql`${nummer}::text`);
  const [beleg] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(sql`${nummerZumVergleich(documents.invoiceNumber)} = ${gesucht} and ${gesucht} <> ''`, documentNotCancelled()))
    .orderBy(sql`${documents.uploadedAt} desc`)
    .limit(1);
  return beleg?.id ?? null;
}
