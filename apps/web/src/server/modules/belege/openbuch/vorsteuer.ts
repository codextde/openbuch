import { eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { lockOpen } from "../beleg-speichern.ts";

/**
 * Den Beleg vorerst ohne Vorsteuer buchen, weil der Rechnung eine Angabe nach § 14 Abs. 4 UStG fehlt (§ 15 Abs. 1 Satz 1
 * Nr. 1 UStG), und wieder zurück zum Abzug nach den Firmendaten. Eine berichtigte Rechnung wirkt auf den Tag der ersten zurück
 * (BFH, V R 26/15), der Abzug geht also nicht verloren.
 */
export async function ohneVorsteuer(actor: string, id: string, ohne: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockOpen(tx, id);
    await tx
      .update(schema.documents)
      .set({ vorsteuerAnteil: ohne ? 0 : null, updatedAt: new Date() })
      .where(eq(schema.documents.id, id));
  });
}
