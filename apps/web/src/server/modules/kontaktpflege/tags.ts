import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { UserError } from "../../errors.ts";
import { OBJEKT_ARTEN, setzeObjektTags } from "../tags/index.ts";

/** Tags an einem Eintrag der Zeitleiste, aus derselben Liste wie bei Kontakten, Belegen und Rechnungen */
export const eintragTagsSchema = z.object({ art: z.enum(OBJEKT_ARTEN), id: z.uuid(), tags: z.array(z.string().max(200)).max(20) });

export async function setzeEintragTags(actor: string, eingabe: z.output<typeof eintragTagsSchema>): Promise<void> {
  await withActor(actor, (tx) => setzeObjektTags(tx, eingabe.art, eingabe.id, eingabe.tags)).catch((error: unknown) => {
    // Fremdschlüssel: Das Objekt ist inzwischen gelöscht
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === "23503") throw new UserError("Den Eintrag gibt es nicht mehr. Lade die Seite neu.");
    throw error;
  });
}
