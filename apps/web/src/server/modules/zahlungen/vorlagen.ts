import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { ueberweisungsvorlagen } from "../../db/openbuch/zahlungen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { betragSchema, zahlungszielSchema } from "./eingabe.ts";
import { ibanSeitBeiWechsel } from "./iban-wechsel.ts";
import { siehtNachLohnAus } from "./lohn-erkennen.ts";
import { ZahlungError } from "./zahlung-error.ts";

export const vorlageSchema = zahlungszielSchema.extend({
  id: z.uuid().nullable(),
  name: z.string().trim().min(1, "Name fehlt").max(80, "Name: höchstens 80 Zeichen"),
  betrag: betragSchema.nullable(),
});

export const listVorlagen = () => db.select().from(ueberweisungsvorlagen).orderBy(asc(ueberweisungsvorlagen.name));

/** Ohne das Recht „Lohn“ fehlen Vorlagen anderer, die nach Lohn aussehen */
export async function vorlagenFuer(actor: string): Promise<Vorlage[]> {
  const alle = await listVorlagen();
  if (sichtDerAnfrage()("lohn")) return alle;
  const lohn = await siehtNachLohnAus(alle.map(({ iban, name, zweck }) => ({ iban, zweck: `${name} ${zweck}` })));
  return alle.filter((v, i) => v.createdBy === actor || !lohn[i]);
}

export type Vorlage = Awaited<ReturnType<typeof listVorlagen>>[number];

export async function vorlageSpeichern(actor: string, { id, ...eingabe }: z.output<typeof vorlageSchema>): Promise<void> {
  const gleichnamig = (await listVorlagen()).find((v) => v.name.toLowerCase() === eingabe.name.toLowerCase() && v.id !== id);
  if (gleichnamig) throw new ZahlungError(`Eine Vorlage „${gleichnamig.name}“ gibt es schon.`, { felder: ["name"] });
  await withActor(actor, async (tx) => {
    if (!id) return tx.insert(ueberweisungsvorlagen).values({ ...eingabe, createdBy: actor });
    const geaendert = await tx
      .update(ueberweisungsvorlagen)
      .set({ ...eingabe, ibanSeit: ibanSeitBeiWechsel(ueberweisungsvorlagen.iban, ueberweisungsvorlagen.ibanSeit, eingabe.iban), updatedAt: new Date() })
      .where(eq(ueberweisungsvorlagen.id, id))
      .returning({ id: ueberweisungsvorlagen.id });
    if (geaendert.length === 0) throw new ZahlungError("Die Vorlage gibt es nicht mehr.");
  });
}

export async function vorlageLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(ueberweisungsvorlagen).where(eq(ueberweisungsvorlagen.id, id)));
}
