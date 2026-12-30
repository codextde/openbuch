import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { sepaAbgaben } from "../db/openbuch/lohn-zahlungen.ts";

/** Ob eine erzeugte Überweisungsdatei Löhne oder ihre Abgaben enthält; Namen und Beträge daraus sieht nur, wer das Recht „Lohn“ hat */
export async function istLohnUeberweisung(id: string): Promise<boolean> {
  const treffer = await db
    .select({ id: schema.sepaPayslipItems.transferId })
    .from(schema.sepaPayslipItems)
    .where(eq(schema.sepaPayslipItems.transferId, id))
    .limit(1);
  if (treffer.length > 0) return true;
  // Beiträge und Lohnsteuer verraten bei wenigen Beschäftigten den Lohn
  const abgaben = await db.select({ id: sepaAbgaben.transferId }).from(sepaAbgaben).where(eq(sepaAbgaben.transferId, id)).limit(1);
  return abgaben.length > 0;
}
