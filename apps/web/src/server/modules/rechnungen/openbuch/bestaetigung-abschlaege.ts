import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { deductionIds, openAbschlaege } from "../advance-deductions.ts";
import { cancelledIds } from "../cancelled-invoices.ts";
import { billsConfirmation, confirmationsOfInvoice } from "../delivery-note-billed.ts";
import type { Invoice, InvoiceLine } from "../invoices.ts";

/*
 * Abschläge zur Auftragsbestätigung lesen und prüfen. Sie hängen wie jede Rechnung zur Bestätigung an invoices.order_confirmation_id,
 * tragen aber keine Position der Bestätigung: Berechnet sind deren Mengen erst mit der Schlussrechnung. Neben Abschlägen gibt es
 * deshalb nur die Schlussrechnung, sonst wäre dieselbe Leistung doppelt berechnet.
 */

const NUR_SCHLUSSRECHNUNG = "Zur Auftragsbestätigung gibt es Abschlagsrechnungen; rechne den Rest mit der Schlussrechnung ab";

/** Festgeschriebene Abschläge der Bestätigung, die noch keine Schlussrechnung abzieht und die zu Kunde, Währung und Steuer passen */
export async function abziehbareAbschlaege(
  q: Db | Tx,
  { id, contactId, document }: { id: string; contactId: string | null; document: { taxTreatment?: string; currency?: string } },
) {
  return (await openAbschlaege(null, q)).filter(
    (a) =>
      a.orderConfirmationId === id &&
      a.contactId === contactId &&
      a.taxTreatment === (document.taxTreatment ?? "regulaer") &&
      a.currency === (document.currency ?? "EUR"),
  );
}

/** Warum eine Rechnung zur Bestätigung so nicht geht; null, wenn sie zu ihren Abschlägen passt */
export const abrechnungNebenAbschlaegen = (abschlaege: number, schluss: boolean): string | null =>
  schluss
    ? abschlaege > 0
      ? null
      : "Zur Auftragsbestätigung gibt es keine festgeschriebene Abschlagsrechnung, die eine Schlussrechnung abziehen könnte."
    : abschlaege > 0
      ? `${NUR_SCHLUSSRECHNUNG}.`
      : null;

/**
 * Was beim Festschreiben gegen eine Rechnung zur Bestätigung spricht, auch über Lieferscheine: Die Schlussrechnung zieht alle Abschläge
 * ihrer Bestätigung ab, neben offenen Abschlägen gibt es keine normale Rechnung und nach der Schlussrechnung keinen Abschlag mehr
 */
export async function bestaetigungsAbschlagIssues(invoice: Pick<Invoice, "id" | "kind" | "variant">, lines: InvoiceLine[], q: Db | Tx): Promise<string[]> {
  if (invoice.kind !== "rechnung") return [];
  const ids = await confirmationsOfInvoice(q, invoice.id);
  if (ids.length === 0) return [];
  if (invoice.variant === "abschlag") {
    const rechnungen = await Promise.all(ids.map((id) => mengenrechnung(q, id, true)));
    return rechnungen.flatMap((r) =>
      r ? [`Zur Auftragsbestätigung gibt es schon Rechnung ${r.number} über die Positionen; Abschläge gehen dann nicht mehr`] : [],
    );
  }
  const abgezogen = new Set(deductionIds(lines));
  const offen = (await openAbschlaege(invoice.id, q)).filter((a) => a.orderConfirmationId && ids.includes(a.orderConfirmationId) && !abgezogen.has(a.id));
  if (invoice.variant !== "schluss") return offen.length > 0 ? [NUR_SCHLUSSRECHNUNG] : [];
  return offen.map((a) => `Abschlagsrechnung ${a.number} zur Auftragsbestätigung ist noch nicht abgezogen`);
}

/** Nicht stornierte Rechnung über die ganze Bestätigung oder einen Teil davon; neben ihr entsteht kein Abschlag */
export async function mengenrechnung(q: Db | Tx, confirmationId: string, nurFestgeschrieben = false): Promise<{ number: string | null } | null> {
  const inv = schema.invoices;
  const [row] = await q
    .select({ number: inv.number })
    .from(inv)
    .where(
      and(
        billsConfirmation(sql`${confirmationId}`),
        eq(inv.kind, "rechnung"),
        or(isNull(inv.variant), ne(inv.variant, "abschlag")),
        nurFestgeschrieben ? eq(inv.status, "final") : undefined,
        sql`${inv.id} not in (${cancelledIds})`,
      ),
    )
    .limit(1);
  return row ?? null;
}
