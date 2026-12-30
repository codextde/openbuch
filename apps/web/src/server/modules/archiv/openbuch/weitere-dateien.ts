import { istTiff } from "@haben/dokumente";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { belegDateien, belegSeiten, buchungDateien } from "../../../db/openbuch/belege.ts";
import { loadFile, sniff } from "../../../storage.ts";
import { csv, type CsvValue, iso } from "../csv.ts";
import type { BelegImArchiv } from "../export-bewirtung.ts";
import { EXTENSIONS, safeName, uniquePath } from "../export-paths.ts";
import type { ArchiveFile } from "../export-zip.ts";
import { groupBy } from "../group-by.ts";
import { type Abschnitt, yearEnd, yearStart } from "../jahr.ts";

/* Weitere Dateien im Jahresarchiv: an Belegen, als Original bearbeiteter Belege und an Buchungen von Hand */

const ohneEndung = (name: string) => name.replace(/\.[^.]+$/, "");

/** Fehlt eine Datei, nennt das Archiv sie unter den Problemen und läuft weiter */
async function lesen(sha256: string, wovon: string, problems: string[]): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await loadFile(sha256));
  } catch (error) {
    problems.push(`${wovon}: Datei nicht lesbar – ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Ohne `mitDateien` nur die Liste, wie bei den Belegen selbst */
export async function* weitereBelegdateien(belege: readonly BelegImArchiv[], problems: string[], mitDateien: boolean): AsyncGenerator<ArchiveFile> {
  if (belege.length === 0) return;
  const ids = belege.map((b) => b.id);
  const angehaengt = await db
    .select({
      documentId: belegDateien.documentId,
      sha256: belegDateien.sha256,
      filename: belegDateien.filename,
      am: belegDateien.hinzugefuegtAt,
      nach: belegDateien.nachBuchung,
    })
    .from(belegDateien)
    .where(inArray(belegDateien.documentId, ids))
    .orderBy(asc(belegDateien.hinzugefuegtAt), asc(belegDateien.id));
  const originale = await db
    .select({ documentId: belegSeiten.documentId, sha256: belegSeiten.quelleSha256, filename: belegSeiten.quelleFilename, am: belegSeiten.erstelltAt })
    .from(belegSeiten)
    .where(inArray(belegSeiten.documentId, ids))
    .orderBy(asc(belegSeiten.erstelltAt), asc(belegSeiten.id));
  const alle = groupBy(
    [...angehaengt.map((d) => ({ ...d, art: "Anhang" })), ...originale.map((d) => ({ ...d, nach: false, art: "Original" }))],
    (d) => d.documentId,
  );
  if (alle.size === 0) return;
  const vergeben = new Set<string>();
  const zeilen: CsvValue[][] = [];
  for (const beleg of belege) {
    for (const datei of alle.get(beleg.id) ?? []) {
      const bytes = mitDateien ? await lesen(datei.sha256, `Beleg ${beleg.id}, ${datei.filename}`, problems) : null;
      const endung = bytes ? (EXTENSIONS[sniff(bytes)?.mimeType ?? ""] ?? (istTiff(bytes) ? "tif" : "bin")) : "bin";
      const stamm = beleg.path.replace(/^belege\/(.*)\.[^.]+$/, "$1");
      const path = uniquePath(vergeben, `belege/weitere/${stamm}_${safeName(ohneEndung(datei.filename))}.${endung}`);
      if (bytes) yield { path, content: bytes, compress: endung === "xml" };
      zeilen.push([beleg.path, bytes ? path : "", datei.filename, datei.art, iso(datei.am), datei.nach ? "ja" : "nein", datei.sha256, beleg.id]);
    }
  }
  yield {
    path: "belege/weitere-dateien.csv",
    content: csv(["Beleg", "Datei im Archiv", "Originaldateiname", "Art", "Hinzugefügt am", "Nach dem Buchen", "SHA-256", "Beleg-ID"], zeilen),
    compress: true,
  };
}

export async function* dateienDerBuchungen(year: Abschnitt, problems: string[]): AsyncGenerator<ArchiveFile> {
  const { journalEntries: e } = schema;
  const dateien = await db
    .select({
      entryId: e.id,
      date: e.date,
      text: e.description,
      sha256: buchungDateien.sha256,
      filename: buchungDateien.filename,
      mimeType: buchungDateien.mimeType,
      am: buchungDateien.hinzugefuegtAt,
    })
    .from(buchungDateien)
    .innerJoin(e, eq(e.id, buchungDateien.entryId))
    .where(and(sql`${e.date} between ${yearStart(year)}::date and ${yearEnd(year)}::date`))
    .orderBy(asc(e.date), asc(buchungDateien.hinzugefuegtAt), asc(buchungDateien.id));
  if (dateien.length === 0) return;
  const vergeben = new Set<string>();
  const zeilen: CsvValue[][] = [];
  for (const datei of dateien) {
    const bytes = await lesen(datei.sha256, `Buchung ${datei.entryId}, ${datei.filename}`, problems);
    const name = `buchungen/${datei.date}_${datei.entryId.slice(0, 8)}_${safeName(ohneEndung(datei.filename))}.${EXTENSIONS[datei.mimeType] ?? "bin"}`;
    const path = uniquePath(vergeben, name);
    if (bytes) yield { path, content: bytes, compress: false };
    zeilen.push([datei.date, datei.text, bytes ? path : "", datei.filename, iso(datei.am), datei.sha256, datei.entryId]);
  }
  yield {
    path: "buchungen/dateien.csv",
    content: csv(["Datum", "Buchungstext", "Datei im Archiv", "Originaldateiname", "Hinzugefügt am", "SHA-256", "Buchung-ID"], zeilen),
    compress: true,
  };
}
