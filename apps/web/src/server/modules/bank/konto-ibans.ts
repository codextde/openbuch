import { eq } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { kontenOhneSumme, kontoIbans } from "../../db/openbuch/konten.ts";

/* Frühere IBANs eines Kontos (bankwechsel.ts): Wer ein Konto über eine IBAN sucht, findet es auch über die alte */

export const fruehereIbans = (q: Db | Tx = db) => q.select({ kontoId: kontoIbans.bankAccountId, iban: kontoIbans.iban }).from(kontoIbans);

/** Das Konto, das diese IBAN früher hatte */
export async function kontoZurFrueherenIban(q: Db | Tx, iban: string) {
  const [treffer] = await q
    .select({ konto: schema.bankAccounts })
    .from(kontoIbans)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, kontoIbans.bankAccountId))
    .where(eq(kontoIbans.iban, iban));
  return treffer?.konto;
}

/** Konten, die im Gesamtstand nicht mitzählen */
export async function kontenAusserSumme(): Promise<Set<string>> {
  return new Set((await db.select({ id: kontenOhneSumme.bankAccountId }).from(kontenOhneSumme)).map((r) => r.id));
}
