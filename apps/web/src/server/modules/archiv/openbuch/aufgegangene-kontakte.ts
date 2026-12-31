import { eq } from "drizzle-orm";
import type { Tx } from "../../../db/index.ts";
import { kontaktangaben } from "../../../db/openbuch/kontakte.ts";

/** Der Kontakt und alle, die in ihm aufgegangen sind: Was an ihnen geändert oder geleert wurde, gilt auch für ihn */
export async function mitAufgegangenen(tx: Tx, contactId: string): Promise<string[]> {
  const aufgegangen = await tx.select({ id: kontaktangaben.id }).from(kontaktangaben).where(eq(kontaktangaben.zusammengefuehrtIn, contactId));
  return [contactId, ...aufgegangen.map(({ id }) => id)];
}
