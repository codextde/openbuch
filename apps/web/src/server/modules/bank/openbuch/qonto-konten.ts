import { eq } from "drizzle-orm";
import { qonto } from "../../../db/openbuch/qonto.ts";
import type { Tx } from "../../../db/index.ts";

/** Eine andere Verbindung ruft diese Konten jetzt ab: Aus Qonto kommen dann nur noch Belege, keine Umsätze (ein Konto, ein Abruf) */
export async function qontoUmsaetzeAbgeben(tx: Tx, bankAccountIds: ReadonlySet<string>): Promise<void> {
  const [row] = await tx.select({ id: qonto.id, konten: qonto.konten }).from(qonto);
  if (!row?.konten.some((k) => k.umsaetze && bankAccountIds.has(k.bankAccountId ?? ""))) return;
  const konten = row.konten.map((k) => (bankAccountIds.has(k.bankAccountId ?? "") ? { ...k, umsaetze: false } : k));
  await tx.update(qonto).set({ konten }).where(eq(qonto.id, row.id));
}
