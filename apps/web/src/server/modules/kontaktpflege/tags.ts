import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { UserError } from "../../errors.ts";
import { type Betrachter, verlange } from "../../rechte/betrachter.ts";
import { OBJEKT_ARTEN, setzeObjektTags, type TagObjekt } from "../tags/index.ts";
import { ladeAufgabe } from "./aufgaben.ts";

/** Tags an einem Eintrag der Zeitleiste, aus derselben Liste wie bei Kontakten, Belegen und Rechnungen */
export const eintragTagsSchema = z.object({ art: z.enum(OBJEKT_ARTEN), id: z.uuid(), tags: z.array(z.string().max(200)).max(20) });

async function darfTaggen(wer: Betrachter, art: TagObjekt, id: string): Promise<boolean> {
  if (art === "aufgabe") return (await ladeAufgabe(wer, id)) !== null;
  return wer.bearbeitet(art === "notiz" || art === "unterlage" ? "kontakte" : "verkauf");
}

export async function setzeEintragTags(wer: Betrachter, eingabe: z.output<typeof eintragTagsSchema>): Promise<void> {
  verlange(await darfTaggen(wer, eingabe.art, eingabe.id));
  await withActor(wer.id, (tx) => setzeObjektTags(tx, eingabe.art, eingabe.id, eingabe.tags)).catch((error: unknown) => {
    // Fremdschlüssel: Das Objekt ist inzwischen gelöscht
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === "23503") throw new UserError("Den Eintrag gibt es nicht mehr. Lade die Seite neu.");
    throw error;
  });
}
