import type { GelesenerLieferant, LieferantMerkmal, LieferantTreffer } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { lieferantenErkennung } from "../../db/openbuch/kontakte.ts";
import { lieferantennameLernen, lieferantennameVergessen, lieferantSuchen } from "../stammdaten/index.ts";
import type { Document } from "./documents.ts";
import { supplierSuggestion } from "./lieferantenvorschlag.ts";

/*
 * Verknüpft den ausgelesenen Lieferanten selbst mit seinem Kontakt (BE-051): Mit ihm gibt es den Abgleich der IBAN, eine
 * Überweisung und den Verlauf am Kontakt. Der Kontakt ändert sich dabei nie; gelernt wird nur, unter welchem Namen er auf
 * Rechnungen steht, wenn jemand ihn am Beleg selbst wählt.
 */

const { documents } = schema;
const mitSteuernummer = z.object({ seller: z.object({ taxNumber: z.string().nullish() }).nullish() });

/** Der Lieferant, wie ihn der Beleg nennt; die Steuernummer liest nur die E-Rechnung (BT-32) */
async function gelesenerLieferant(q: Db | Tx, doc: Pick<Document, "id" | "extraction" | "supplierName">): Promise<GelesenerLieferant | null> {
  if (!doc.extraction) return null;
  const { contact, iban } = await supplierSuggestion(doc.id, q);
  return {
    name: contact.name ?? doc.supplierName,
    ustId: contact.ustId ?? "",
    steuernummer: mitSteuernummer.safeParse(doc.extraction).data?.seller?.taxNumber ?? "",
    iban: iban?.valid ? iban.iban : "",
    email: contact.email ?? "",
    plz: contact.plz ?? "",
  };
}

/** Eigene Rechnungen, erhaltene Gutschriften und „kein Beleg“ haben keinen Lieferanten */
const ohneLieferant = (extraction: Document["extraction"]) =>
  !extraction || Boolean(extraction.eigeneRechnung) || Boolean(extraction.gutschrift) || extraction.keinBeleg === true;

/**
 * Nach dem Auslesen, in eigener Transaktion: Ein eindeutiger Treffer wird verknüpft und als erkannt vermerkt; eine
 * bestehende Verknüpfung bleibt
 */
export async function lieferantVerknuepfen(tx: Tx, id: string): Promise<void> {
  const [doc] = await tx.select().from(documents).where(eq(documents.id, id)).for("update");
  if (!doc || doc.supplierContactId || doc.lockedAt || doc.status !== "neu" || doc.abgelegtAm) return;
  await tx.delete(lieferantenErkennung).where(eq(lieferantenErkennung.id, id));
  const gelesen = ohneLieferant(doc.extraction) ? null : await gelesenerLieferant(tx, doc);
  const treffer = gelesen && (await lieferantSuchen(tx, gelesen)).treffer;
  if (!treffer) return;
  await tx
    .update(documents)
    .set({ supplierContactId: treffer.id, supplierName: doc.supplierName.trim() || treffer.name, updatedAt: new Date() })
    .where(eq(documents.id, id));
  await tx.insert(lieferantenErkennung).values({ id, contactId: treffer.id, merkmale: treffer.merkmale });
}

/** Beim Speichern gewählt oder gelöst: Der gedruckte Name gilt künftig für den gewählten Kontakt und nicht mehr für den abgewählten */
export async function lieferantVonHand(tx: Tx, vorher: Document, contactId: string | null): Promise<void> {
  if (vorher.supplierContactId === contactId) return;
  await tx.delete(lieferantenErkennung).where(eq(lieferantenErkennung.id, vorher.id));
  const name = ohneLieferant(vorher.extraction) ? "" : (await gelesenerLieferant(tx, vorher))?.name;
  if (!name) return;
  if (vorher.supplierContactId) await lieferantennameVergessen(tx, vorher.supplierContactId, name);
  if (contactId) await lieferantennameLernen(tx, contactId, name);
}

export interface LieferantHinweis {
  /** Vom Auslesen verknüpft, mit dem, woran es ihn erkannt hat */
  erkannt: { contactId: string; merkmale: LieferantMerkmal[] } | null;
  /** Nicht eindeutig: diese Kontakte kommen in Frage */
  zurWahl: LieferantTreffer[];
}

/** Für die Seite eines ungebuchten Belegs */
export async function lieferantHinweis(doc: Document): Promise<LieferantHinweis> {
  if (doc.supplierContactId) {
    const [erkannt] = await db.select().from(lieferantenErkennung).where(eq(lieferantenErkennung.id, doc.id));
    const gilt = erkannt?.contactId === doc.supplierContactId;
    return { erkannt: gilt ? { contactId: erkannt.contactId, merkmale: erkannt.merkmale as LieferantMerkmal[] } : null, zurWahl: [] };
  }
  const gelesen = ohneLieferant(doc.extraction) ? null : await gelesenerLieferant(db, doc);
  if (!gelesen) return { erkannt: null, zurWahl: [] };
  const { treffer, zurWahl } = await lieferantSuchen(db, gelesen);
  return { erkannt: null, zurWahl: treffer ? [treffer] : zurWahl };
}
