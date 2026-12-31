import { type Cents, type Discount, discountFromColumns, formatQuantityWithUnit, positionsbetraege, type PriceMode, taxIncluded, taxOf } from "@haben/core";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { rechnungspositionen } from "../../../db/openbuch/positionen.ts";
import type { LineInput } from "../draft-schema.ts";
import { lineInputOf } from "../invoice-drafts.ts";
import type { Invoice, InvoiceLine } from "../invoices.ts";

/* Was von den Positionen einer Rechnung nach ihren festgeschriebenen Korrekturen noch übrig ist, in Menge und Betrag */

export interface Standzeile {
  /** Bezeichnung, Artikelnummer, Einheit und Satz: Daran erkennt eine Korrektur die Position ihrer Rechnung */
  position: string;
  description: string;
  unit: string;
  taxRate: number;
  /** Mit dem Vorzeichen des Betrags; 0 bei einem Einzelpreis von 0 */
  menge: number;
  /** Einzelpreis ohne Vorzeichen, in Hundertstel Cent */
  preis: number;
  /** Nach allen Rabatten, im Preismodus der Rechnung */
  betrag: Cents;
}

interface Beleg {
  lines: readonly (Omit<LineInput, "deductionOf"> & { deductionOf?: string | null | undefined })[];
  discount: Discount | null;
  priceMode: PriceMode;
}

export const belegstand = (beleg: Pick<Invoice, "priceMode" | "discountPercent" | "discountAmount">, lines: readonly InvoiceLine[]): Beleg => ({
  lines: lines.map((line) => ({ ...lineInputOf(line), deductionOf: line.deductionOf })),
  discount: discountFromColumns(beleg.discountPercent, beleg.discountAmount),
  priceMode: beleg.priceMode,
});

/** Positionen eines Belegs ohne die abgezogenen Abschläge */
export function standzeilen({ lines, discount, priceMode }: Beleg, modus: PriceMode): Standzeile[] {
  const betraege = positionsbetraege([...lines], discount);
  return lines.flatMap((line, i) => {
    if (line.deductionOf) return [];
    const betrag = betraege[i]!;
    const preis = line.unitPriceExact ?? line.unitPrice * 100;
    const { description, unit, taxRate } = line;
    return [
      {
        position: JSON.stringify([description.trim(), line.itemNumber || "", unit, taxRate]),
        ...{ description, unit, taxRate },
        menge: line.quantity * Math.sign(preis),
        preis: Math.abs(preis),
        betrag: priceMode === modus ? betrag : modus === "brutto" ? betrag + taxOf(betrag, taxRate) : betrag - taxIncluded(betrag, taxRate),
      },
    ];
  });
}

/** Zeilen der Rechnung und ihrer festgeschriebenen Korrekturen, ohne die Korrektur `ohne` */
export async function korrekturstand(q: Db | Tx, original: Invoice, ohne?: string): Promise<{ berechnet: Standzeile[]; korrigiert: Standzeile[] }> {
  const i = schema.invoices;
  const korrekturen = await q
    .select()
    .from(i)
    .where(and(eq(i.correctsId, original.id), eq(i.kind, "korrektur"), eq(i.status, "final"), ohne ? ne(i.id, ohne) : undefined));
  const belege = [original, ...korrekturen];
  const l = schema.invoiceLines;
  const lines = await q
    .select(rechnungspositionen)
    .from(l)
    .where(
      inArray(
        l.invoiceId,
        belege.map(({ id }) => id),
      ),
    )
    .orderBy(asc(l.position));
  const eigene = (beleg: Invoice) => lines.filter(({ invoiceId }) => invoiceId === beleg.id);
  const zeilen = (beleg: Invoice) => standzeilen(belegstand(beleg, eigene(beleg)), original.priceMode);
  return { berechnet: zeilen(original), korrigiert: korrekturen.flatMap(zeilen) };
}

export const summe = (zeilen: readonly Standzeile[], feld: "menge" | "betrag") => zeilen.reduce((bisher, zeile) => bisher + zeile[feld], 0);

/**
 * Noch nicht zurückgenommene Menge einer Position. Als zurückgenommen zählt eine Zeile zum berechneten Einzelpreis; zu einem anderen
 * ist sie ein Nachlass und mindert nur den Betrag. Was eine Korrektur zusätzlich berechnet, kommt dazu.
 */
export function offeneMenge(berechnet: readonly Standzeile[], korrigiert: readonly Standzeile[]): number {
  const menge = summe(berechnet, "menge");
  const zaehlt = ({ menge: eigene, preis }: Standzeile) => Math.sign(eigene) === Math.sign(menge) || berechnet.some((zeile) => zeile.preis === preis);
  return Math.abs(menge) + Math.sign(menge) * summe(korrigiert.filter(zaehlt), "menge");
}

export const schonZurueck = ({ description, unit }: Pick<Standzeile, "description" | "unit">, offen: number) =>
  offen > 0
    ? `Von der Position „${description}“ lassen sich nur noch ${formatQuantityWithUnit(offen, unit)} zurücknehmen`
    : `Die Position „${description}“ ist schon ganz zurückgenommen`;
