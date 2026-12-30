import { and, eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { nichtEinzelnStorniert } from "./anlagen-bestand.ts";

/** Die Anlagen, die beim Buchen aus dem Beleg entstanden sind (#1469) oder höhere Kosten bekamen (#3938), in der Reihenfolge ihrer Nummern am Beleg; leer ohne */
export async function assetsOfDocument(documentId: string): Promise<{ id: string; name: string }[]> {
  const a = schema.assets;
  const n = schema.assetAdditions;
  const neue = await db
    .select({ id: a.id, name: a.name, nummer: a.documentAssetNumber })
    .from(a)
    .where(and(eq(a.documentId, documentId), nichtEinzelnStorniert));
  const ergaenzte = await db
    .select({ id: a.id, name: a.name, nummer: n.documentAssetNumber })
    .from(n)
    .innerJoin(a, eq(a.id, n.assetId))
    .where(eq(n.documentId, documentId));
  return [...neue, ...ergaenzte].sort((x, y) => (x.nummer ?? 1) - (y.nummer ?? 1)).map(({ id, name }) => ({ id, name }));
}
