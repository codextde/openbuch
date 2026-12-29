import { belegartWorte, type InvoiceDocumentType } from "@haben/core";
import { and, gte, inArray } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { laufendeOnlineZahlungen } from "../kundenlinks/index.ts";

/*
 * Vom Mahnen ausgenommen (#4051): Bis einschließlich des Datums entsteht keine Mahnung und keine geht per E-Mail hinaus,
 * danach gilt die Rechnung ohne Zutun wieder als mahnbar. Gesetzt und aufgehoben wird in dunning-hold-change.ts.
 */

export interface DunningHold {
  until: string;
  /** Intern, steht auf keinem Schreiben und geht nicht über die API hinaus */
  reason: string;
  /** Wegen einer laufenden Online-Zahlung; endet von selbst und lässt sich nicht aufheben */
  zahlung?: true;
}

/** Die heute noch geltenden Ausnahmen je Rechnung; eine abgelaufene bleibt stehen, zählt aber nicht mehr */
export async function dunningHoldsFor(invoiceIds: string[], today: string, q: Db | Tx = db): Promise<Map<string, DunningHold>> {
  if (invoiceIds.length === 0) return new Map();
  const table = schema.dunningHolds;
  const rows = await q
    .select({ invoiceId: table.invoiceId, until: table.holdUntil, reason: table.reason })
    .from(table)
    .where(and(inArray(table.invoiceId, invoiceIds), gte(table.holdUntil, today)));
  const zahlungen = [...(await laufendeOnlineZahlungen(invoiceIds, today, q))].map(([id, hold]) => [id, { ...hold, zahlung: true as const }] as const);
  return new Map<string, DunningHold>([...zahlungen, ...rows.map(({ invoiceId, ...hold }) => [invoiceId, hold] as const)]);
}

export const dunningHoldMessage = (documentType: InvoiceDocumentType | null, { until, zahlung }: DunningHold): string =>
  zahlung
    ? `Zu dieser ${belegartWorte(documentType).wort} läuft eine Online-Zahlung. Mahnen geht wieder, wenn sie gebucht oder gescheitert ist.`
    : `Diese ${belegartWorte(documentType).wort} ist bis ${formatDate(until)} vom Mahnen ausgenommen.`;

export async function assertNotHeld(invoice: { id: string; documentType: InvoiceDocumentType | null }, today: string, q: Db | Tx = db): Promise<void> {
  const hold = (await dunningHoldsFor([invoice.id], today, q)).get(invoice.id);
  if (hold) throw new UserError(dunningHoldMessage(invoice.documentType, hold));
}
