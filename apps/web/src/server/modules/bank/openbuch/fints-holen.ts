import { type FintsKonto, type FintsWeiter, fintsUmsaetze } from "@haben/import";
import { eq } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { BankError } from "../bank-error.ts";
import type { Abruf } from "../fints-abruf.ts";

/** Bricht ab, wenn die Verbindung inzwischen getrennt ist. In einer Transaktion wartet ein Trennen bis zu deren Ende */
export async function assertVerbunden(a: Pick<Abruf, "id">, q: Db | Tx): Promise<void> {
  const { id } = schema.fintsConnections;
  const [verbindung] = await q.select({ id }).from(schema.fintsConnections).where(eq(id, a.id)).for("key share");
  if (!verbindung) throw new BankError("Die Verbindung wurde inzwischen getrennt.");
}

/**
 * Fragt die Bank nach den Umsätzen und verwirft ihre Antwort, wenn die Verbindung inzwischen getrennt ist: Danach speichert
 * Haben nichts mehr und merkt sich keine TAN-Abfrage, die PIN und Bankdaten im Speicher hielte.
 */
export async function umsaetzeHolen(a: Abruf, konto: FintsKonto, von: string, weiter?: FintsWeiter) {
  const antwort = await fintsUmsaetze(a.client, konto, von, a.today, weiter);
  await assertVerbunden(a, db);
  return antwort;
}
