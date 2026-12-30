import { eq } from "drizzle-orm";
import type { schema, Tx } from "../../db/index.ts";
import { barzahlungUmbuchungen } from "../../db/openbuch/barzahlung.ts";
import { datumGesperrt, LedgerError, type openBooks } from "./ledger.ts";

/**
 * Storno im Journal: ob die Buchung eine Umbuchung nach bank/barzahlung.ts ist. Sie trägt keine Umsatzsteuer, ihr Storno steht deshalb wie
 * am Beleg an ihrem Tag, auch wenn die Voranmeldung schon gesendet ist. Ist der Tag gesperrt, geht es nur am Beleg: Dort steht, was das heißt.
 */
export async function umbuchungAnIhremTag(
  tx: Tx,
  books: Awaited<ReturnType<typeof openBooks>>,
  entry: typeof schema.journalEntries.$inferSelect,
): Promise<boolean> {
  const u = barzahlungUmbuchungen;
  const [umbuchung] = await tx.select({ id: u.journalEntryId }).from(u).where(eq(u.journalEntryId, entry.id));
  if (!umbuchung) return false;
  const grund = await datumGesperrt(tx, books, entry.date, true);
  if (grund) throw new LedgerError(`${grund} Heb die Umbuchung am Beleg auf, in der Karte „Mehr als 10.000 € bar bezahlt“.`);
  return true;
}
