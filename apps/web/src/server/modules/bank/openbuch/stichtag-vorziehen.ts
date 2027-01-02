import { addDays } from "@haben/core";
import { and, eq, gte, lt, max, notInArray } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { importGilt } from "../../../db/openbuch/bankabgleich.ts";

/**
 * Stichtag einer Quelle, wenn der Abruf weiter zurückgehen soll als beim ersten Mal: der gewählte Tag, solange davor nichts aus einer
 * Datei oder von Hand im Konto steht, sonst der Tag nach dem letzten solchen Umsatz. Später als der erste Stichtag wird er nie.
 */
export async function vorgezogenerStichtag(
  tx: Tx,
  bankAccountId: string,
  { provider, cutoverDate }: { provider: string; cutoverDate: string | null },
  abWann: string,
): Promise<string | null> {
  if (!cutoverDate || abWann >= cutoverDate) return cutoverDate;
  const [t, i] = [schema.bankTransactions, schema.bankImports];
  const [andere] = await tx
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
