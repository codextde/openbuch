import { gekuerzterDateiname } from "@haben/core";
import { and, asc, eq, inArray } from "drizzle-orm";
import { gepruefteDateiAblegen, type GepruefteDatei, type HochgeladeneDatei, pdfOderBildPruefen } from "../../datei-pruefen.ts";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { lohnbuchungDateien, lohnbuchungen } from "../../db/openbuch/lohnbuero.ts";
import { MAX_DOCUMENT_SIZE } from "../../grenzen.ts";
import { sha256Of } from "../../storage.ts";
import { LohnbueroError } from "./eingabe.ts";

/*
 * Unterlagen einer Lohnbuchung: das Lohnjournal als PDF oder Bild und die eingelesene Datei des Büros. Sie bleiben, wie sie
 * eingegangen sind (§ 147 Abs. 1 Nr. 4 und Abs. 2 AO).
 */

const d = lohnbuchungDateien;
const MAX_DATEIEN = 10;

const fehler = (meldung: string) => new LohnbueroError(meldung);

function dateiPruefen(datei: HochgeladeneDatei): GepruefteDatei {
  if (/\.(csv|txt)$/i.test(datei.filename)) {
    if (datei.bytes.byteLength === 0) throw fehler(`${datei.filename}: Die Datei ist leer.`);
    if (datei.bytes.byteLength > MAX_DOCUMENT_SIZE) throw fehler(`${datei.filename}: größer als 20 MB.`);
    const filename = gekuerzterDateiname(datei.filename.split(/[\\/]/).pop() ?? "", 200, "ende");
    return { sha256: sha256Of(datei.bytes), mimeType: "text/csv", filename };
  }
  return pdfOderBildPruefen(datei, { art: "Lohnjournal", typen: ["pdf", "jpeg", "png", "webp"], fehler });
}

/** Prüft alle Dateien vor der ersten Schreibung; dieselbe Datei zählt einmal */
export function dateienPruefen(dateien: readonly HochgeladeneDatei[]): { datei: HochgeladeneDatei; geprueft: GepruefteDatei }[] {
  if (dateien.length > MAX_DATEIEN) throw fehler(`Höchstens ${MAX_DATEIEN} Dateien auf einmal.`);
  const geprueft = dateien.map((datei) => ({ datei, geprueft: dateiPruefen(datei) }));
  return geprueft.filter((d, i) => geprueft.findIndex((a) => a.geprueft.sha256 === d.geprueft.sha256) === i);
}

/** Legt geprüfte Dateien ab; vor dem ersten Audit-Eintrag aufrufen (Dateisperre vor der Sperre der Hash-Kette) */
export async function dateienAblegen(tx: Tx, geprueft: ReturnType<typeof dateienPruefen>) {
  const sortiert = [...geprueft].sort((a, b) => a.geprueft.sha256.localeCompare(b.geprueft.sha256));
  const abgelegt = [];
  for (const { datei, geprueft: angaben } of sortiert) abgelegt.push(await gepruefteDateiAblegen(tx, datei, angaben));
  return abgelegt;
}

/** Hängt Unterlagen an eine gebuchte Lohnbuchung, etwa das nachgereichte Lohnjournal */
export async function dateienErgaenzen(actor: string, lohnbuchungId: string, dateien: readonly HochgeladeneDatei[]): Promise<void> {
  const geprueft = dateienPruefen(dateien);
  if (geprueft.length === 0) throw fehler("Wähle eine Datei.");
  await withActor(actor, async (tx) => {
    const [buchung] = await tx.select({ id: lohnbuchungen.id }).from(lohnbuchungen).where(eq(lohnbuchungen.id, lohnbuchungId));
    if (!buchung) throw fehler("Die Lohnbuchung gibt es nicht.");
    const abgelegt = await dateienAblegen(tx, geprueft);
    const neu = await tx
      .insert(d)
      .values(abgelegt.map((a) => ({ lohnbuchungId, ...a })))
      .onConflictDoNothing()
      .returning({ id: d.id });
    if (neu.length === 0)
      throw fehler(geprueft.length === 1 ? "Diese Datei hängt schon an der Lohnbuchung." : "Diese Dateien hängen schon an der Lohnbuchung.");
  });
}

export async function lohnbuchungDatei(lohnbuchungId: string, id: string) {
  const [datei] = await db
    .select({ filename: d.filename, sha256: d.sha256, mimeType: d.mimeType })
    .from(d)
    .where(and(eq(d.id, id), eq(d.lohnbuchungId, lohnbuchungId)));
  return datei ?? null;
}

export async function dateienDer(ids: readonly string[], q: Db | Tx = db) {
  if (ids.length === 0) return [];
  return q
    .select({ id: d.id, lohnbuchungId: d.lohnbuchungId, filename: d.filename, mimeType: d.mimeType, size: d.size })
    .from(d)
    .where(inArray(d.lohnbuchungId, [...ids]))
    .orderBy(asc(d.hinzugefuegtAt), asc(d.filename));
}
