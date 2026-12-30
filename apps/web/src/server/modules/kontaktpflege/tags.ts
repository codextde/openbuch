import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { aufgaben } from "../../db/openbuch/kontaktpflege.ts";
import { UserError } from "../../errors.ts";
import { type Betrachter, verlange } from "../../rechte/betrachter.ts";
import { OBJEKT_ARTEN, setzeObjektTags, type TagObjekt } from "../tags/index.ts";
import { ladeAufgabe } from "./aufgaben.ts";

/** Tags an einem Eintrag der Zeitleiste, aus derselben Liste wie bei Kontakten, Belegen und Rechnungen */
export const eintragTagsSchema = z.object({ art: z.enum(OBJEKT_ARTEN), id: z.uuid(), tags: z.array(z.string().max(200)).max(20) });

/** Ob jemand Einträge dieser Art taggen darf; eine Aufgabe jeder, der sie sieht */
export const darfTaggen = ({ intern, bearbeitet }: Betrachter, art: TagObjekt): boolean =>
  art === "aufgabe" ? intern : bearbeitet(art === "notiz" || art === "unterlage" ? "kontakte" : "verkauf");

export async function setzeEintragTags(wer: Betrachter, eingabe: z.output<typeof eintragTagsSchema>): Promise<void> {
  verlange(darfTaggen(wer, eingabe.art) && (eingabe.art !== "aufgabe" || (await ladeAufgabe(wer, eingabe.id)) !== null));
  await withActor(wer.id, async (tx) => {
    await setzeObjektTags(tx, eingabe.art, eingabe.id, eingabe.tags);
    // Die Tags stehen auch im Formular der Aufgabe: Wer es gerade offen hat, soll sie nicht zurücksetzen
    if (eingabe.art === "aufgabe") await tx.update(aufgaben).set({ geaendertAt: sql`now()` }).where(eq(aufgaben.id, eingabe.id));
  }).catch((error: unknown) => {
    // Fremdschlüssel: Das Objekt ist inzwischen gelöscht
    if ((error as { cause?: { code?: string } } | null)?.cause?.code === "23503") throw new UserError("Den Eintrag gibt es nicht mehr. Lade die Seite neu.");
    throw error;
  });
}
