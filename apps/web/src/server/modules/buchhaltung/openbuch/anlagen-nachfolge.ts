import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { schema, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { anlagenAngaben } from "../../../db/openbuch/anlagen.ts";
import { type assetUpdateSchema, updateAssetIn } from "../assets.ts";
import { nichtEinzelnStorniert } from "./anlagen-bestand.ts";

/*
 * Ein stornierter Beleg mit Anlagegut wird richtig erfasst und wieder gebucht (BE-121): Die neue Anlage bekommt, was an der alten
 * im Anlagenverzeichnis eingetragen war, etwa die private Nutzung eines Autos. Im Beleg selbst steht davon nichts.
 */

const { assets: a, vehicles } = schema;
type Aenderung = Omit<z.infer<typeof assetUpdateSchema>, "name">;

function eingetragen(alt: typeof a.$inferSelect, methode: string): [name: string, aenderung: Aenderung][] {
  return [
    ...(alt.privateUse ? [["Die private Nutzung", { privateUse: alt.privateUse }] satisfies [string, Aenderung]] : []),
    ...(alt.specialDepreciation.length > 0 ? [["Die Sonderabschreibung", { specialDepreciation: alt.specialDepreciation }] satisfies [string, Aenderung]] : []),
    ...(alt.linearFromYear !== null && alt.method === methode
      ? [["Der Wechsel zur linearen Abschreibung", { linearFromYear: alt.linearFromYear }] satisfies [string, Aenderung]]
      : []),
  ];
}

/** Passt eine Angabe nicht mehr, etwa weil die Kosten jetzt andere sind, steht sie als Aufgabe in der Notiz der neuen Anlage */
export async function anlagenangabenUebernehmen(tx: Tx, altBelegId: string, neuBelegId: string): Promise<void> {
  const vonBeleg = (id: string) =>
    tx
      .select()
      .from(a)
      .where(and(eq(a.documentId, id), nichtEinzelnStorniert));
  const alte = await vonBeleg(altBelegId);
  if (alte.length === 0) return;
  for (const neu of await vonBeleg(neuBelegId)) {
    const alt = alte.find((x) => (x.documentAssetNumber ?? 1) === (neu.documentAssetNumber ?? 1) && x.kind === neu.kind);
    if (!alt) continue;
    await tx.update(vehicles).set({ assetId: neu.id, updatedAt: new Date() }).where(eq(vehicles.assetId, alt.id));
    const [angaben] = await tx.select().from(anlagenAngaben).where(eq(anlagenAngaben.assetId, alt.id));
    if (angaben) {
      // Die Inventarnummer klebt am Gegenstand und gilt nur einmal
      await tx.update(anlagenAngaben).set({ inventarnummer: null }).where(eq(anlagenAngaben.assetId, alt.id));
      await tx
        .insert(anlagenAngaben)
        .values({ ...angaben, assetId: neu.id, ersetztId: alt.id })
        .onConflictDoNothing();
    }
    const notiz = alt.note ? [alt.note] : [];
    for (const [name, aenderung] of eingetragen(alt, neu.method)) {
      try {
        // Eigener Sicherungspunkt: Was nicht passt, hält die Buchung des Belegs nicht auf
        await tx.transaction((sp) => updateAssetIn(sp, neu.id, { name: neu.name, ...aenderung }));
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        notiz.push(`${name} der stornierten Anlage passt hier nicht mehr: ${error.message} Trag sie neu ein.`);
      }
    }
    if (notiz.length > 0)
      await tx
        .update(a)
        .set({ note: notiz.join("\n").slice(0, 2000) })
        .where(eq(a.id, neu.id));
  }
}
