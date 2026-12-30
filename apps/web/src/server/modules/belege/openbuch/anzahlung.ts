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
import { and, eq, gt, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../../db/index.ts";
import { today } from "../../../today.ts";

/* Geleistete Anzahlungen am Beleg (packages/core/src/openbuch/anzahlung.ts): was bei einem Lieferanten offen ist und sich abziehen lässt */

type Lieferant = Pick<typeof schema.documents.$inferSelect, "id" | "supplierContactId" | "supplierName">;
type Firma = Parameters<typeof gewinnermittlungAmTag>[0];

const mitBilanz = (firma: Firma, belegdatum: string | null) => gewinnermittlungAmTag(firma, belegdatum ?? today()) === "bilanz";

/**
 * Kategorien zur Wahl am Beleg; die geleistete Anzahlung nur, wo sie auf die Rechnung wartet: in der EÜR ist sie gleich Ausgabe. Eigene
 * Verpflegung nur, wo der Inhaber reist: in GmbH, UG und eG ist auch der Geschäftsführer Arbeitnehmer
 */
export const belegkategorien = ({ documentDate }: { documentDate: string | null }, firma: Firma): ExpenseCategory[] => [
  ...BELEGKATEGORIEN,
  ...(isKapitalgesellschaft(firma.rechtsform) ? [] : (["eigeneVerpflegung"] as const)),
  ...(mitBilanz(firma, documentDate) ? [GELEISTETE_ANZAHLUNG] : []),
];

export interface OffeneAnzahlung extends Anzahlungszeile {
  lieferant: string;
}

interface Zeile extends OffeneAnzahlung {
  kontakt: string | null;
}

const vergleichsname = (name: string): string => name.trim().toLowerCase();

/** Derselbe Lieferant: derselbe Kontakt oder derselbe Name, auch wenn nur einer der Belege einen Kontakt hat */
const derselbe = (a: Pick<Zeile, "kontakt" | "lieferant">, b: Pick<Zeile, "kontakt" | "lieferant">): boolean =>
  (a.kontakt !== null && a.kontakt === b.kontakt) || (a.lieferant.trim() !== "" && vergleichsname(a.lieferant) === vergleichsname(b.lieferant));

/** Gebuchte, nicht stornierte Positionen auf dem Konto der Anzahlungen; mit `bis` bis zu diesem Belegdatum, ohne den Beleg selbst */
async function anzahlungszeilen(q: Db | Tx, { nur, bis }: { nur?: Lieferant; bis?: string } = {}): Promise<Zeile[]> {
  const zeilen = await q.execute<Record<string, string | null>>(sql`
    select d.id, d.document_date::text as datum, d.supplier_name as lieferant, d.supplier_contact_id::text as kontakt,
           coalesce(nullif(d.invoice_number, ''), d.filename) as text, s.tax_rate, s.net
      from document_splits s join documents d on d.id = s.document_id
     where s.category = ${GELEISTETE_ANZAHLUNG} and d.status = 'gebucht' and not exists (select 1 from document_cancellations c where c.document_id = d.id)
       and ${bis ? sql`d.document_date <= ${bis}` : sql`true`} and ${nur ? sql`d.id <> ${nur.id}` : sql`true`}`);
  const alle = zeilen.map((z) => ({
    ...{ documentId: z.id!, datum: z.datum!, lieferant: z.lieferant!, kontakt: z.kontakt!, text: z.text! },
    ...{ taxRate: Number(z.tax_rate), net: Number(z.net) },
  }));
  return nur ? alle.filter((z) => derselbe(z, { kontakt: nur.supplierContactId, lieferant: nur.supplierName })) : alle;
}

/** Offene Anzahlungen beim Lieferanten eines Entwurfs, älteste zuerst; leer ohne Lieferant */
export async function anzahlungenAmBeleg(beleg: Lieferant & { lockedAt: Date | null }, q: Db | Tx = db): Promise<Anzahlungszeile[]> {
  return beleg.lockedAt ? [] : offeneAnzahlungen(await anzahlungszeilen(q, { nur: beleg }));
}

/** Alle offenen Anzahlungen mit Rechnung, je Lieferant verrechnet; wer derselbe ist, entscheidet dieselbe Regel wie beim Abzug */
export async function anzahlungenOffen(bis?: string): Promise<OffeneAnzahlung[]> {
  const lieferanten = (await anzahlungszeilen(db, bis ? { bis } : {})).reduce<Zeile[][]>((gruppen, z) => {
    const dabei = gruppen.filter((g) => g.some((x) => derselbe(x, z)));
    return [...gruppen.filter((g) => !dabei.includes(g)), [...dabei.flat(), z]];
  }, []);
  return lieferanten.flatMap((zeilen) =>
    offeneAnzahlungen(zeilen).map((z) => ({ ...z, lieferant: zeilen.find((x) => x.documentId === z.documentId)!.lieferant })),
  );
}

/** Zwei Schlussrechnungen zugleich zögen sonst dieselbe Anzahlung ab; ebenso der Storno der Anzahlung neben der Schlussrechnung */
export const sperreAnzahlungen = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.anzahlungen'))`);

/** Warum sich eine Anzahlungsrechnung nicht stornieren lässt: Schlussrechnungen haben mehr abgezogen, als ohne sie noch angezahlt wäre */
export async function abgezogeneAnzahlung(q: Db | Tx, beleg: Lieferant): Promise<string | null> {
  const s = schema.documentSplits;
  const eigene = await q
    .select({ taxRate: s.taxRate })
    .from(s)
    .where(and(eq(s.documentId, beleg.id), eq(s.category, GELEISTETE_ANZAHLUNG), gt(s.net, 0)));
  if (eigene.length === 0) return null;
  const uebrige = await anzahlungszeilen(q, { nur: beleg });
  const rest = (satz: number) => uebrige.filter((z) => z.taxRate === satz).reduce((summe, z) => summe + z.net, 0);
  if (eigene.every((e) => rest(e.taxRate) >= 0)) return null;
  const abzug = uebrige.filter((z) => z.net < 0 && rest(z.taxRate) < 0).toSorted((a, b) => b.datum.localeCompare(a.datum))[0]!;
  return `Die Rechnung ${abzug.text} zieht diese Anzahlung schon ab. Storniere zuerst sie, dann die Anzahlung.`;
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
  if (positionen.some((p) => p.category === GELEISTETE_ANZAHLUNG && p.net < 0)) await sperreAnzahlungen(tx);
  const { documentDate: belegdatum, serviceFrom: leistungVon, serviceTo: leistungBis } = beleg;
  return anzahlungFehlt({
    positionen: positionen.map((p) => ({ ...p, taxRate: p.taxRate ?? 0 })),
    bilanz: mitBilanz(company, belegdatum),
    mitVorsteuer: !beleg.reverseCharge && betraege.some((b) => b.taxRate > 0 && b.vorsteuerAnteil !== 0),
    leistungSteht: belegdatum !== null && leistungNichtAusgefuehrt({ belegdatum, leistungVon, leistungBis }),
    offen: await anzahlungenAmBeleg(beleg, tx),
  });
}
