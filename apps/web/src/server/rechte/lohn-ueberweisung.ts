import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";

/** Ob eine erzeugte Überweisungsdatei Löhne enthält; Namen und Beträge daraus sieht nur, wer das Recht „Lohn“ hat */
export async function istLohnUeberweisung(id: string): Promise<boolean> {
  const treffer = await db
    .select({ id: schema.sepaPayslipItems.transferId })
    .from(schema.sepaPayslipItems)
    .where(eq(schema.sepaPayslipItems.transferId, id))
    .limit(1);
  return treffer.length > 0;
}
