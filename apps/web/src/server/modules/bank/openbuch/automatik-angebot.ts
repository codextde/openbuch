import { purposeContainsNumber, transactionHasReference } from "@haben/core";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { automatikAngebote } from "../../../db/openbuch/bankabgleich.ts";
import { BankError } from "../bank-error.ts";
import { automatischZugeordnetSql } from "../auto-zuordnung-kennzeichen.ts";
import type { transactionDetail } from "../transaction-detail.ts";

/*
 * Wer eindeutige Zahlungen von Hand zuordnet, bekommt je Konto einmal das Angebot, das OpenBuch zu überlassen (auto-zuordnung.ts,
 * auto-ueberweisungen.ts). Gezählt wird nur, was der Haken am Konto auch gebucht hätte: ein ganzer Zahlungseingang, der die Nummer seiner
 * Rechnung nennt, und die Abbuchung einer Überweisung aus OpenBuch mit ihrer Referenz.
 */

const ANGEBOT_AB = 3;
/** So viele der letzten Zuordnungen zählen; älteres sagt nichts über die Zahlungen von heute */
const LETZTE = 30;

const a = schema.allocations;
const t = schema.bankTransactions;
const b = schema.bankAccounts;

/** Konten, an denen der Haken geht und noch niemand geantwortet hat */
const offenesAngebot = (id: string) =>
  and(
    eq(b.id, id),
    eq(b.autoAllocationEnabled, false),
    isNull(b.excludedAt),
    isNull(b.closedOn),
    sql`${b.purpose} not in ('privat', 'kreditkarte')`,
    sql`not exists (select 1 from ${automatikAngebote} g where g.bank_account_id = ${b.id})`,
  );

/** Die letzten ganzen Zuordnungen von Hand zu einer Rechnung oder einem Beleg, je Umsatz und ob sie eindeutig war */
async function vonHand(bankAccountId: string, q: Db | Tx) {
  const rows = await q
    .select({
      id: t.id,
      kind: a.kind,
      number: schema.invoices.number,
      purpose: t.purpose,
      bankReference: t.bankReference,
      endToEndId: t.endToEndId,
      amount: t.amount,
      referenzen: sql<string[]>`array(select s.end_to_end_id from ${schema.sepaTransferItems} s where s.document_id = ${a.documentId})`,
    })
    .from(a)
    .innerJoin(t, eq(t.id, a.transactionId))
    .leftJoin(schema.invoices, eq(schema.invoices.id, a.invoiceId))
    .where(
      and(
        eq(t.bankAccountId, bankAccountId),
        inArray(a.kind, ["invoice", "document"]),
        eq(a.amount, t.amount),
        isNull(a.reversesId),
        sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
        sql`not ${automatischZugeordnetSql(sql`${a.id}`)}`,
      ),
    )
    .orderBy(desc(a.createdAt))
    .limit(LETZTE);
  return rows.map((r) => ({
    id: r.id,
    eindeutig:
      r.kind === "invoice"
        ? r.amount > 0 && Boolean(r.number) && purposeContainsNumber(r.purpose, r.number!)
        : r.amount < 0 && r.referenzen.some((referenz) => transactionHasReference(r, referenz)),
  }));
}

/** Angebot am gerade zugeordneten Umsatz; null, wenn es nichts anzubieten gibt */
export async function automatikAngebot(
  { transaction }: Pick<NonNullable<Awaited<ReturnType<typeof transactionDetail>>>, "transaction">,
  q: Db | Tx = db,
): Promise<{ bankAccountId: string; konto: string; anzahl: number } | null> {
  if (transaction.open !== 0) return null;
  const [konto] = await q.select({ id: b.id, name: b.name }).from(b).where(offenesAngebot(transaction.bankAccountId));
  if (!konto) return null;
  const eindeutige = (await vonHand(konto.id, q)).filter((z) => z.eindeutig);
  if (!eindeutige.some((z) => z.id === transaction.id) || eindeutige.length < ANGEBOT_AB) return null;
  return { bankAccountId: konto.id, konto: konto.name, anzahl: eindeutige.length };
}

export const automatikAntwortSchema = z.object({ bankAccountId: z.uuid(), einschalten: z.boolean() });

/** Schaltet die Automatik des Kontos ein oder lehnt ab; danach fragt OpenBuch an diesem Konto nicht mehr */
export async function beantworteAutomatikAngebot(actor: string, input: z.infer<typeof automatikAntwortSchema>): Promise<void> {
  const { bankAccountId, einschalten } = automatikAntwortSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [konto] = await tx.select().from(b).where(eq(b.id, bankAccountId)).for("update");
    if (!konto || konto.excludedAt) throw new BankError("Konto nicht gefunden.");
    if (einschalten && (konto.closedOn || konto.purpose === "privat" || konto.purpose === "kreditkarte"))
      throw new BankError("An diesem Konto ordnet OpenBuch nichts automatisch zu.");
    if (einschalten && !konto.autoAllocationEnabled) await tx.update(b).set({ autoAllocationEnabled: true }).where(eq(b.id, bankAccountId));
    await tx
      .insert(automatikAngebote)
      .values({ bankAccountId, angenommen: einschalten, createdBy: actor })
      .onConflictDoUpdate({ target: automatikAngebote.bankAccountId, set: { angenommen: einschalten, createdBy: actor, createdAt: new Date() } });
  });
}
