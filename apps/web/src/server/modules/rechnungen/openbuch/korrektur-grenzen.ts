import { formatRate, type TaxBreakdown } from "@haben/core";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import type { Invoice, InvoiceLine } from "../invoices.ts";

/*
 * Grenzen einer Korrektur über das Netto der ganzen Rechnung hinaus (correction-checks.ts): Steht noch ein anderer Satz auf
 * der Rechnung, bliebe das Netto über 0, obwohl die Umsatzsteuer eines Satzes darunter fällt oder dieselbe Position zum
 * zweiten Mal zurückgenommen wird. Beides minderte die Steuer für Entgelt, das es nie gab (§ 17 Abs. 1 UStG).
 */

/** Ein Satz, den diese Korrektur unter 0 mindert; gerechnet in der Währung der Rechnung, damit Kurse nicht um Cent verschieben */
export function satzProblem(bisher: readonly TaxBreakdown[], eigene: readonly TaxBreakdown[], wort: string): string | null {
  const zuViel = eigene.find((zeile) => {
    if (zeile.base >= 0 && zeile.tax >= 0) return false;
    const gleiche = [...bisher, ...eigene].filter(({ rate }) => rate === zeile.rate);
    const summe = (feld: "base" | "tax") => gleiche.reduce((n, t) => n + t[feld], 0);
    return summe("base") < 0 || summe("tax") < 0;
  });
  return zuViel ? `Die Korrekturen mindern die ${wort} zum Steuersatz ${formatRate(zuViel.rate)} unter 0` : null;
}

type Zeile = Pick<InvoiceLine, "description" | "itemNumber" | "unit" | "taxRate" | "net">;

const dieselbe = ({ description, itemNumber, unit, taxRate }: Zeile) => JSON.stringify([description.trim(), itemNumber, unit, taxRate]);

/**
 * Eine Position, die mit den früheren Korrekturen zusammen mehr als ganz zurückgenommen wäre. Erkannt wird sie an Bezeichnung,
 * Artikelnummer, Einheit und Satz; eine umbenannte Zeile begrenzt nur satzProblem.
 */
export async function positionProblem(q: Db | Tx, invoice: Invoice, original: Invoice, eigene?: readonly InvoiceLine[]): Promise<string | null> {
  const l = schema.invoiceLines;
  const i = schema.invoices;
  const zeilen = await q
    .select({
      invoiceId: l.invoiceId,
      description: l.description,
      itemNumber: l.itemNumber,
      unit: l.unit,
      taxRate: l.taxRate,
      net: l.net,
    })
    .from(l)
    .innerJoin(i, eq(i.id, l.invoiceId))
    .where(
      and(
        isNull(l.deductionOf),
        or(
          inArray(l.invoiceId, [original.id, ...(eigene ? [] : [invoice.id])]),
          and(eq(i.correctsId, original.id), eq(i.kind, "korrektur"), eq(i.status, "final"), ne(i.id, invoice.id)),
        ),
      ),
    )
    .orderBy(asc(l.position), sql`${l.id}`);
  const alle = [...zeilen, ...(eigene ?? []).filter((zeile) => !zeile.deductionOf).map((zeile) => ({ ...zeile, invoiceId: invoice.id }))];
  for (const position of alle.filter(({ invoiceId }) => invoiceId === invoice.id)) {
    const gleiche = alle.filter((zeile) => dieselbe(zeile) === dieselbe(position));
    const berechnet = gleiche.filter(({ invoiceId }) => invoiceId === original.id);
    if (position.net >= 0 || berechnet.length === 0) continue;
    // Je Zeile kann das Netto um einen Cent gerundet sein
    if (gleiche.reduce((summe, { net }) => summe + net, 0) < -gleiche.length) return `Die Position „${position.description}“ ist schon ganz zurückgenommen`;
  }
  return null;
}
