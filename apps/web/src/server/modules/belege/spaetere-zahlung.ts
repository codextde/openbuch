import { eq, sql } from "drizzle-orm";
import type { Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { DocumentError } from "./document-error.ts";

/** Später bar oder privat bezahlt (beleg-bezahlen.ts): Die Zahlung geht zuerst zurück, samt ihrer Zeile im Kassenbuch */
export async function pruefeOhneSpaetereZahlung(tx: Tx, documentId: string) {
  const b = belegzahlungen;
  const [row] = await tx
    .select({ summe: sql<string>`coalesce(sum(${b.amount}), 0)` })
    .from(b)
    .where(eq(b.documentId, documentId));
  if (Number(row?.summe) !== 0) throw new DocumentError("Der Beleg ist bar oder privat bezahlt. Storniere erst die Zahlung am Beleg, dann den Beleg.");
}
