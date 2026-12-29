import { eq } from "drizzle-orm";
import type { Tx } from "../../../db/index.ts";
import { belegZahlungsangaben as angaben } from "../../../db/openbuch/belegzahlung.ts";

/** Abbuchung, IBAN und Skonto an den Beleg, der an die Stelle des alten tritt; was dort schon steht, bleibt */
export async function zahlungsangabenUebernehmen(tx: Tx, vonId: string, nachId: string): Promise<void> {
  const [alt] = await tx.select().from(angaben).where(eq(angaben.documentId, vonId));
  if (alt)
    await tx
      .insert(angaben)
      .values({ ...alt, documentId: nachId, updatedAt: new Date() })
      .onConflictDoNothing();
}
