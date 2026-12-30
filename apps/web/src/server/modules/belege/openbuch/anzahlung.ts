import {
  type Anzahlungszeile,
  anzahlungFehlt,
  type BasisPoints,
  BELEGKATEGORIEN,
  type ExpenseCategory,
  GELEISTETE_ANZAHLUNG,
  gewinnermittlungAmTag,
  isKapitalgesellschaft,
  leistungNichtAusgefuehrt,
  offeneAnzahlungen,
} from "@haben/core";
import { sql } from "drizzle-orm";
import { db, type Db, type Tx, type schema } from "../../../db/index.ts";
import { today } from "../../../today.ts";

/* Geleistete Anzahlungen am Beleg (packages/core/src/openbuch/anzahlung.ts): was bei einem Lieferanten offen ist und sich abziehen lässt */

type Lieferant = Pick<typeof schema.documents.$inferSelect, "id" | "supplierContactId" | "supplierName">;
type Firma = Parameters<typeof gewinnermittlungAmTag>[0];

const mitBilanz = (firma: Firma, belegdatum: string | null) => gewinnermittlungAmTag(firma, belegdatum ?? today()) === "bilanz";

/**
 * Kategorien zur Wahl am Beleg; die geleistete Anzahlung nur, wo sie auf die Rechnung wartet: in der EÜR ist sie gleich Ausgabe. Eigene
 * Verpflegung nur, wo der Inhaber reist: in GmbH und UG ist auch der Geschäftsführer Arbeitnehmer
 */
export const belegkategorien = ({ documentDate }: { documentDate: string | null }, firma: Firma): ExpenseCategory[] => [
  ...BELEGKATEGORIEN,
  ...(isKapitalgesellschaft(firma.rechtsform) ? [] : (["eigeneVerpflegung"] as const)),
  ...(mitBilanz(firma, documentDate) ? [GELEISTETE_ANZAHLUNG] : []),
];

export interface OffeneAnzahlung extends Anzahlungszeile {
  lieferant: string;
}

/** Gebuchte, nicht stornierte Positionen auf dem Konto der Anzahlungen; mit `bis` bis zu diesem Belegdatum, ohne den Beleg selbst */
async function anzahlungszeilen(q: Db | Tx, { nur, bis }: { nur?: Lieferant; bis?: string } = {}): Promise<(OffeneAnzahlung & { schluessel: string })[]> {
  const zeilen = await q.execute<Record<string, string>>(sql`
    select d.id, d.document_date::text as datum, d.supplier_name as lieferant, coalesce(d.supplier_contact_id::text, lower(btrim(d.supplier_name))) as schluessel,
           coalesce(nullif(d.invoice_number, ''), d.filename) as text, s.tax_rate, s.net
      from document_splits s join documents d on d.id = s.document_id
     where s.category = ${GELEISTETE_ANZAHLUNG} and d.status = 'gebucht' and not exists (select 1 from document_cancellations c where c.document_id = d.id)
       and ${bis ? sql`d.document_date <= ${bis}` : sql`true`}
       and ${
         nur
           ? sql`d.id <> ${nur.id} and (d.supplier_contact_id = ${nur.supplierContactId} or lower(btrim(d.supplier_name)) = lower(btrim(${nur.supplierName})))`
           : sql`true`
       }`);
  return zeilen.map((z) => ({
    ...{ documentId: z.id!, datum: z.datum!, lieferant: z.lieferant!, schluessel: z.schluessel!, text: z.text! },
    ...{ taxRate: Number(z.tax_rate), net: Number(z.net) },
  }));
}

/** Offene Anzahlungen beim Lieferanten eines Entwurfs, älteste zuerst; leer ohne Lieferant */
export async function anzahlungenAmBeleg(beleg: Lieferant & { lockedAt: Date | null }, q: Db | Tx = db): Promise<Anzahlungszeile[]> {
  if (beleg.lockedAt || (!beleg.supplierContactId && beleg.supplierName.trim() === "")) return [];
  return offeneAnzahlungen(await anzahlungszeilen(q, { nur: beleg }));
}

/** Alle offenen Anzahlungen mit Rechnung, je Lieferant verrechnet */
export async function anzahlungenOffen(bis?: string): Promise<OffeneAnzahlung[]> {
  const alle = await anzahlungszeilen(db, bis ? { bis } : {});
  return [...new Set(alle.map((z) => z.schluessel))].flatMap((schluessel) => {
    const zeilen = alle.filter((z) => z.schluessel === schluessel);
    return offeneAnzahlungen(zeilen).map((z) => ({ ...z, lieferant: zeilen[0]!.lieferant }));
  });
}

type Beleg = Lieferant & Pick<typeof schema.documents.$inferSelect, "documentDate" | "lockedAt" | "serviceFrom" | "serviceTo" | "reverseCharge">;

/** Hinweise vor dem Buchen, wenn eine Position auf dem Konto der Anzahlungen steht */
export async function anzahlungHinweise(
  tx: Tx,
  beleg: Beleg,
  positionen: readonly { category: string | null; taxRate: BasisPoints | null; net: number }[],
  company: Firma,
  betraege: readonly { taxRate: BasisPoints; vorsteuerAnteil: number | null }[],
): Promise<string[]> {
  if (!positionen.some((p) => p.category === GELEISTETE_ANZAHLUNG)) return [];
  const { documentDate: belegdatum, serviceFrom: leistungVon, serviceTo: leistungBis } = beleg;
  return anzahlungFehlt({
    positionen: positionen.map((p) => ({ ...p, taxRate: p.taxRate ?? 0 })),
    bilanz: mitBilanz(company, belegdatum),
    mitVorsteuer: !beleg.reverseCharge && betraege.some((b) => b.taxRate > 0 && b.vorsteuerAnteil !== 0),
    leistungSteht: belegdatum !== null && leistungNichtAusgefuehrt({ belegdatum, leistungVon, leistungBis }),
    offen: await anzahlungenAmBeleg(beleg, tx),
  });
}
