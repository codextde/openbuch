import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { sepaAbgaben } from "../db/openbuch/lohn-zahlungen.ts";
import { ueberweisungPosten } from "../db/openbuch/zahlungen.ts";

/** Ob eine erzeugte Überweisungsdatei Löhne, ihre Abgaben oder etwas anderes zum Lohn enthält; Namen und Beträge daraus sieht nur, wer das Recht „Lohn“ hat */
export async function istLohnUeberweisung(id: string): Promise<boolean> {
  const treffer = await db
    .select({ id: schema.sepaPayslipItems.transferId })
    .from(schema.sepaPayslipItems)
    .where(eq(schema.sepaPayslipItems.transferId, id))
    .limit(1);
  if (treffer.length > 0) return true;
  // Beiträge und Lohnsteuer verraten bei wenigen Beschäftigten den Lohn
  const abgaben = await db.select({ id: sepaAbgaben.transferId }).from(sepaAbgaben).where(eq(sepaAbgaben.transferId, id)).limit(1);
  if (abgaben.length > 0) return true;
  const p = ueberweisungPosten;
  const freie = await db
    .select({ id: p.transferId })
    .from(p)
    .where(and(eq(p.transferId, id), p.lohn))
    .limit(1);
  return freie.length > 0;
}
