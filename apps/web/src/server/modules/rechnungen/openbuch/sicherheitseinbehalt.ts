import { type Cents, einbehaltPlan, einbehaltProblem, type Ratenplan, kaeuferAnzeige } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { invoiceExtras, retentionReleases } from "../../../db/openbuch/belegangaben.ts";
import { cancelledIds } from "../cancelled-invoices.ts";
import { InvoiceError } from "../invoice-error.ts";
import type { Invoice } from "../invoices.ts";

/*
 * Sicherheitseinbehalt festgeschriebener Rechnungen. Betrag und Tag stehen in den versiegelten Angaben der Rechnung; hier wird
 * daraus der Plan mit zwei Raten, den Rechnungsliste, Mahnwesen, offene Posten und Liquidität lesen (ratenzahlung.ts).
 */

const { invoices } = schema;

const geltend = and(eq(invoices.status, "final"), eq(invoices.kind, "rechnung"), isNotNull(invoiceExtras.retentionAmount));

/** Je Rechnung mit Einbehalt ihr Plan; mit `bis` der Stand an diesem Tag */
export async function einbehaltPlaene(invoiceIds: string[], q: Db | Tx = db, bis?: string): Promise<[string, Ratenplan][]> {
  if (invoiceIds.length === 0) return [];
  const rows = await q
    .select({
      id: invoices.id,
      gross: invoices.gross,
      issueDate: invoices.issueDate,
      dueDate: invoices.dueDate,
      amount: invoiceExtras.retentionAmount,
      due: invoiceExtras.retentionDue,
      releasedOn: retentionReleases.releasedOn,
    })
    .from(invoices)
    .innerJoin(invoiceExtras, eq(invoiceExtras.id, invoices.id))
    .leftJoin(retentionReleases, eq(retentionReleases.id, invoices.id))
    .where(and(inArray(invoices.id, invoiceIds), geltend));
  return rows.map(({ id, amount, due, releasedOn, ...rechnung }) => [
    id,
    einbehaltPlan({ amount: amount!, dueDate: due! }, rechnung, bis && releasedOn && releasedOn > bis ? null : releasedOn),
  ]);
}

/** Was am Einbehalt eines Entwurfs nicht passt */
export async function einbehaltIssues(invoice: Invoice, q: Db | Tx): Promise<string[]> {
  const [row] = await q
    .select({ amount: invoiceExtras.retentionAmount, dueDate: invoiceExtras.retentionDue })
    .from(invoiceExtras)
    .where(eq(invoiceExtras.id, invoice.id));
  if (!row || row.amount === null || row.dueDate === null) return [];
  const problem = einbehaltProblem({ amount: row.amount, dueDate: row.dueDate }, invoice);
  return problem ? [problem] : [];
}

/** Vorzeitig fällig stellen, etwa weil du eine Bürgschaft gestellt hast (§ 17 Abs. 3 VOB/B); ein zweiter Aufruf ändert nichts */
export async function einbehaltFaelligStellen(actor: string, invoiceId: string, today: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [plan] = await einbehaltPlaene([invoiceId], tx);
    if (!plan) throw new InvoiceError("Zu dieser Rechnung gibt es keinen Sicherheitseinbehalt.");
    if (plan[1].installments[1]!.dueDate <= today) throw new InvoiceError("Der Sicherheitseinbehalt ist schon fällig.");
    await tx.insert(retentionReleases).values({ id: invoiceId, releasedOn: today }).onConflictDoNothing();
  });
}

/** Doch wieder zum vereinbarten Tag */
export async function einbehaltWiederSpaeter(actor: string, invoiceId: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(retentionReleases).where(eq(retentionReleases.id, invoiceId)));
}

export interface OffenerEinbehalt {
  id: string;
  number: string;
  customer: string;
  amount: Cents;
  dueDate: string;
}

/** Rechnungen mit Einbehalt, der spätestens am Tag `bis` fällig wird und nicht storniert ist; ob er bezahlt ist, sagt die Rechnungsliste */
export async function einbehalteBis(bis: string, q: Db | Tx = db): Promise<OffenerEinbehalt[]> {
  const rows = await q
    .select({
      id: invoices.id,
      number: invoices.number,
      buyer: invoices.buyer,
      amount: invoiceExtras.retentionAmount,
      dueDate: sql<string>`coalesce(${retentionReleases.releasedOn}, ${invoiceExtras.retentionDue})::text`,
    })
    .from(invoices)
    .innerJoin(invoiceExtras, eq(invoiceExtras.id, invoices.id))
    .leftJoin(retentionReleases, eq(retentionReleases.id, invoices.id))
    .where(and(geltend, sql`${invoices.id} not in (${cancelledIds})`, sql`coalesce(${retentionReleases.releasedOn}, ${invoiceExtras.retentionDue}) <= ${bis}`))
    .orderBy(asc(invoiceExtras.retentionDue));
  return rows.map(({ buyer, ...row }) => ({ ...row, customer: kaeuferAnzeige(buyer), number: row.number!, amount: row.amount! }));
}
