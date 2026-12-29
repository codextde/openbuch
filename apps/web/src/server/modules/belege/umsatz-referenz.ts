import { eq, or, type SQL } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { belegUmsatz } from "../../db/openbuch/bankabgleich.ts";

/* Beleg über die Schnittstelle mit der Referenz seiner Abbuchung (`bankTransactionReference`) */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Der eine Umsatz mit dieser ID, Bankreferenz oder End-to-End-ID; ein falscher Treffer wäre schlimmer als eine Absage */
export async function umsatzZurReferenz(referenz: string): Promise<{ id: string } | { problem: string }> {
  const t = schema.bankTransactions;
  const suche: SQL | undefined = UUID.test(referenz) ? eq(t.id, referenz.toLowerCase()) : or(eq(t.bankReference, referenz), eq(t.endToEndId, referenz));
  const treffer = await db.select({ id: t.id, amount: t.amount }).from(t).where(suche).limit(2);
  const [umsatz] = treffer;
  if (!umsatz) return { problem: `Kein Bankumsatz mit der Referenz „${referenz}“.` };
  if (treffer.length > 1) return { problem: `Mehrere Bankumsätze tragen die Referenz „${referenz}“. Gib die ID des Umsatzes an.` };
  if (umsatz.amount >= 0) return { problem: `Der Bankumsatz zur Referenz „${referenz}“ ist ein Eingang. Zu ihm gehört eine Rechnung, kein Beleg.` };
  return { id: umsatz.id };
}

/** Merkt den Umsatz am Beleg; zugeordnet wird erst mit „Buchen und zuordnen“ */
export async function merkeUmsatz(actor: string, documentId: string, transactionId: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx.insert(belegUmsatz).values({ documentId, transactionId }).onConflictDoUpdate({ target: belegUmsatz.documentId, set: { transactionId } }),
  );
}
