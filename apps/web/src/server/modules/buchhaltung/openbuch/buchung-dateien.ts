import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { gepruefteDateiAblegen, type HochgeladeneDatei, pdfOderBildPruefen } from "../../../datei-pruefen.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { buchungDateien as dateien } from "../../../db/openbuch/belege.ts";
import { loadFile } from "../../../storage.ts";
import { ManualEntryError } from "../manual.ts";

/*
 * Dateien zu einer Buchung von Hand, etwa der Vertrag zum Darlehen. Die Buchung ist festgeschrieben, deshalb kommen Dateien
 * nur dazu und bleiben (Trigger haben_append_only); wann eine kam, steht an ihr.
 */

/** So viele Dateien nimmt eine Buchung */
export const BUCHUNG_DATEIEN_HOECHSTENS = 20;

export const buchungDateien = (entryId: string) =>
  db
    .select({ id: dateien.id, filename: dateien.filename, hinzugefuegtAt: dateien.hinzugefuegtAt })
    .from(dateien)
    .where(eq(dateien.entryId, entryId))
    .orderBy(asc(dateien.hinzugefuegtAt), asc(dateien.id));

export async function buchungDateiLaden(id: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const [datei] = await db.select().from(dateien).where(eq(dateien.id, id));
  return datei ? { bytes: await loadFile(datei.sha256), filename: datei.filename, mimeType: datei.mimeType } : null;
}

export const buchungDateienAnhaengen = (actor: string, entryId: string, neue: HochgeladeneDatei[]): Promise<void> =>
  withActor(actor, (tx) => buchungDateienAnhaengenIn(tx, entryId, neue));

export async function buchungDateienAnhaengenIn(tx: Tx, entryId: string, neue: HochgeladeneDatei[]): Promise<void> {
  const geprueft = neue.map((datei) => ({
    datei,
    pruefung: pdfOderBildPruefen(datei, {
      art: "Anhang",
      typen: ["pdf", "jpeg", "png", "webp", "heic"],
      fehler: (meldung) => new ManualEntryError(meldung),
    }),
  }));
  const { journalEntries: e } = schema;
  // Sperrt die Buchung: Zwei gleichzeitige Uploads zählen nacheinander
  const [buchung] = await tx
    .select({ id: e.id })
    .from(e)
    .where(and(eq(e.id, entryId), inArray(e.sourceType, ["manuell", "eroeffnung"]), isNull(e.reversesId)))
    .for("update");
  if (!buchung) throw new ManualEntryError("Die Buchung von Hand gibt es nicht.");
  const da = new Set((await tx.select({ sha256: dateien.sha256 }).from(dateien).where(eq(dateien.entryId, entryId))).map((d) => d.sha256));
  const dazu = geprueft.filter(({ pruefung }, i) => !da.has(pruefung.sha256) && geprueft.findIndex((g) => g.pruefung.sha256 === pruefung.sha256) === i);
  if (da.size + dazu.length > BUCHUNG_DATEIEN_HOECHSTENS) throw new ManualEntryError(`Eine Buchung nimmt höchstens ${BUCHUNG_DATEIEN_HOECHSTENS} Dateien.`);
  for (const { datei, pruefung } of dazu) await tx.insert(dateien).values({ entryId, ...(await gepruefteDateiAblegen(tx, datei, pruefung)) });
}
