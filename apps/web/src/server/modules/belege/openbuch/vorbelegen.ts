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

/** Ohne Rechtsform und Zusatz: „Amazon EU S.à r.l.“ und „Amazon EU SARL, Niederlassung Deutschland“ sind ein Lieferant */
const kernname = (name: string): string =>
  name
    .split(",")[0]!
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/\b(gmbh|mbh|ag|kg|ohg|ug|se|ltd|limited|inc|co|e\.? ?k\.?|s\.? ?a\.? ?r\.? ?l\.?)(?=\W|$)/g, " ")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const gleicherName = (a: string, b: string): boolean => a !== "" && b !== "" && (a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `));

/**
 * Der jüngste nicht stornierte Beleg mit dieser Rechnungsnummer von diesem Lieferanten. Dieselbe Nummer haben auch andere; ein Beleg, der
 * seinen Lieferanten noch nicht nennt, zählt mit.
 */
export async function belegMitRechnungsnummer(nummer: string, lieferant: { kontakt: string | null; name: string }): Promise<string | null> {
  const gesucht = nummerZumVergleich(sql`${nummer}::text`);
  const { contacts } = schema;
  const belege = await db
    .select({ id: documents.id, kontakt: documents.supplierContactId, name: documents.supplierName, kontaktname: contacts.name })
    .from(documents)
    .leftJoin(contacts, eq(contacts.id, documents.supplierContactId))
    .where(and(sql`${nummerZumVergleich(documents.invoiceNumber)} = ${gesucht} and ${gesucht} <> ''`, documentNotCancelled()))
    .orderBy(sql`${documents.uploadedAt} desc`)
    .limit(50);
  const gesuchter = kernname(lieferant.name);
  const passend = belege.find((beleg) => {
    if (lieferant.kontakt !== null && beleg.kontakt === lieferant.kontakt) return true;
    const namen = [beleg.name, beleg.kontaktname ?? ""].map(kernname).filter(Boolean);
    return namen.length === 0 || namen.some((name) => gleicherName(name, gesuchter));
  });
  return passend?.id ?? null;
}
