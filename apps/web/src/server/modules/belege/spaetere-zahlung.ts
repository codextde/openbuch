import { eq, sql } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { DocumentError } from "./document-error.ts";

/** Später bar oder privat bezahlt (beleg-bezahlen.ts): Die Zahlung geht zuerst zurück, samt ihrer Zeile im Kassenbuch */
export async function spaetereZahlungHindernis(q: Db | Tx, documentId: string): Promise<string | null> {
  const b = belegzahlungen;
  const [row] = await q
    .select({ summe: sql<string>`coalesce(sum(${b.amount}), 0)` })
    .from(b)
    .where(eq(b.documentId, documentId));
  return Number(row?.summe) === 0 ? null : "Der Beleg ist bar oder privat bezahlt. Storniere erst die Zahlung am Beleg, dann den Beleg.";
}

export async function pruefeOhneSpaetereZahlung(tx: Tx, documentId: string) {
  const hindernis = await spaetereZahlungHindernis(tx, documentId);
  if (hindernis) throw new DocumentError(hindernis);
}
