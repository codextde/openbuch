import { naechsteArtikelnummer } from "@haben/core";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";

/*
 * Eine Artikelnummer gehört zu einem Artikel, auch wenn er archiviert ist. Bestände von früher und aus einem Umzug können Nummern
 * doppelt haben und bleiben bearbeitbar; geprüft wird nur, wer eine Nummer neu vergibt. Darum kein Index in der Datenbank.
 */

export class ArtikelnummerError extends UserError {}

const a = schema.articles;

export const gleicheArtikelnummer = (x: string, y: string): boolean => x.trim().toLowerCase() === y.trim().toLowerCase();

/** Wirft, wenn ein anderer Artikel die Nummer hat. Die Sperre hält zwei gleichzeitige Eingaben auseinander. */
export async function assertArtikelnummerFrei(tx: Tx, nummer: string | undefined, id?: string): Promise<void> {
  if (!nummer?.trim()) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.artikelnummer'))`);
  const [anderer] = await tx
    .select({ description: a.description, archivedAt: a.archivedAt })
    .from(a)
    .where(and(eq(sql`lower(btrim(${a.number}))`, nummer.trim().toLowerCase()), id ? ne(a.id, id) : undefined))
    .limit(1);
  if (!anderer) return;
  const wo = anderer.archivedAt ? "im archivierten Artikel" : "im Artikel";
  throw new ArtikelnummerError(`Die Artikelnummer ${nummer.trim()} steht schon ${wo} „${anderer.description}“. Wähle eine andere.`, { felder: ["number"] });
}

/** Vorschlag für einen neuen Artikel; null ohne Nummern, die auf eine Zahl enden */
export async function vorschlagArtikelnummer(): Promise<string | null> {
  const nummern = await db.select({ number: a.number }).from(a).where(ne(a.number, ""));
  return naechsteArtikelnummer(nummern.map((row) => row.number));
}
