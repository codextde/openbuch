import { addDays } from "@haben/core";
import { and, eq, gte, lt, max, notInArray } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { importGilt } from "../../../db/openbuch/bankabgleich.ts";

type Lesend = Pick<Tx, "select">;

/**
 * Stichtag einer Quelle, wenn der Abruf weiter zurückgehen soll als beim ersten Mal: der gewählte Tag, solange davor nichts aus einer
 * Datei oder von Hand im Konto steht, sonst der Tag nach dem letzten solchen Umsatz. Später als der erste Stichtag wird er nie.
 */
export async function vorgezogenerStichtag(
  q: Lesend,
  bankAccountId: string,
  { provider, cutoverDate }: { provider: string; cutoverDate: string | null },
  abWann: string,
): Promise<string | null> {
  if (!cutoverDate || abWann >= cutoverDate) return cutoverDate;
  const [t, i] = [schema.bankTransactions, schema.bankImports];
  const [andere] = await q
    .select({ letzter: max(t.bookingDate) })
    .from(t)
    .innerJoin(i, eq(i.id, t.importId))
    .where(
      and(
        ...[eq(t.bankAccountId, bankAccountId), gte(t.bookingDate, abWann), lt(t.bookingDate, cutoverDate)],
        ...[notInArray(i.format, [`${provider}-api`, "ruecknahme"]), importGilt],
      ),
    );
  return andere?.letzter ? addDays(andere.letzter, 1) : abWann;
}

/** Erster Tag, den ein Abruf in diesem Konto füllen darf, wenn er ab `abWann` holen soll */
export async function abrufAb(q: Lesend, quelle: { provider: string; externalAccountId: string }, bankAccountId: string, abWann: string): Promise<string> {
  const s = schema.importSources;
  const [bindung] = await q
    .select()
    .from(s)
    .where(and(eq(s.provider, quelle.provider), eq(s.externalAccountId, quelle.externalAccountId)));
  if (bindung) return (await vorgezogenerStichtag(q, bankAccountId, bindung, abWann)) ?? abWann;
  // Wie beim Stichtag einer neuen Bindung (andere-importe.ts): Nach Umsätzen von Hand beginnt der Abruf am Tag danach
  const [e, t] = [schema.bankManualEntries, schema.bankTransactions];
  const [vonHand] = await q
    .select({ letzter: max(t.bookingDate) })
    .from(t)
    .innerJoin(e, eq(e.transactionId, t.id))
    .where(eq(t.bankAccountId, bankAccountId));
  return [abWann, ...(vonHand?.letzter ? [addDays(vonHand.letzter, 1)] : [])].sort().at(-1)!;
}
