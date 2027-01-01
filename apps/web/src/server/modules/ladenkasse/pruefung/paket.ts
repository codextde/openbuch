import { addMonthsAnchored, datumDeutsch } from "@haben/core";
import { dsfinvkExport } from "@haben/import";
import { z } from "zod";
import { fehlertext } from "../../../fehlertext.ts";
import { loadFile } from "../../../storage.ts";
import { type ArchiveFile, zipArchive } from "../../archiv/index.ts";
import { ladeKasse, offenerTag } from "../ablauf/lesen.ts";
import { LadenkasseError } from "../fehler.ts";
import { dsfinvkTag } from "./dsfinvk.ts";
import { abschluesseVon, ladePrueftage, ladeTseVon, type Prueftag } from "./lesen.ts";
import { type SicherungRow, sicherungenFuer, sichereTse } from "./sichern.ts";

/*
 * „Für das Finanzamt“: alle Aufzeichnungen einer Kasse in einem Zeitraum als ZIP, mit dem Export nach DSFinV-K und den
 * Aufzeichnungen der TSE als TAR (§ 4 KassenSichV, AEAO zu § 146a, Nr. 2.3).
 */

const einJahrSpaeter = (tag: string) => addMonthsAnchored(tag, 12, Number(tag.slice(8)));

export const zeitraumSchema = z
  .object({ kasseId: z.uuid(), von: z.iso.date(), bis: z.iso.date() })
  .refine(({ von, bis }) => von <= bis, "Der Zeitraum endet vor seinem Anfang.")
  .refine(({ von, bis }) => bis < einJahrSpaeter(von), "Höchstens ein Jahr auf einmal.");
export type Exportzeitraum = z.input<typeof zeitraumSchema>;

/** Kleinster und größter Signaturzähler je TSE in diesen Tagen */
function signaturbereiche(tage: readonly Prueftag[]): Map<string, { von: number; bis: number }> {
  const bereiche = new Map<string, { von: number; bis: number }>();
  for (const { vorgang, ende } of tage.flatMap((t) => t.bons)) {
    if (!ende?.zaehler) continue;
    const da = bereiche.get(vorgang.tseId) ?? { von: ende.zaehler, bis: ende.zaehler };
    bereiche.set(vorgang.tseId, { von: Math.min(da.von, ende.zaehler), bis: Math.max(da.bis, ende.zaehler) });
  }
  return bereiche;
}

async function sicherungenZu(tage: readonly Prueftag[]): Promise<{ sicherungen: SicherungRow[]; fehlt: string[] }> {
  const sicherungen: SicherungRow[] = [];
  const fehlt: string[] = [];
  for (const [tseId, { von, bis }] of signaturbereiche(tage)) {
    const da = await sicherungenFuer(tseId, von, bis);
    sicherungen.push(...da);
    if ((da.at(-1)?.bis ?? 0) < bis) fehlt.push(tseId);
  }
  return { sicherungen, fehlt };
}

export interface Exportvorschau {
  abschluesse: number;
  belege: number;
  hinweise: string[];
}

/** Holt vor dem Herunterladen, was der TSE noch fehlt, und sagt, was nicht im Export stehen wird */
export async function bereiteExportVor(actor: string, input: Exportzeitraum): Promise<Exportvorschau> {
  const { kasseId, von, bis } = zeitraumSchema.parse(input);
  const tage = await ladePrueftage(await abschluesseVon(kasseId, von, bis));
  const offen = await offenerTag(kasseId);
  const hinweise =
    offen && offen.tag >= von && offen.tag <= bis
      ? [`Der Kassentag vom ${datumDeutsch(offen.tag)} ist noch offen und fehlt im Export. Schließe ihn vorher ab.`]
      : [];
  for (const tseId of (await sicherungenZu(tage)).fehlt) {
    const fehler = await sichereTse(actor, tseId).then(() => null, fehlertext);
    if (fehler) hinweise.push(`Die neuesten Aufzeichnungen der TSE fehlen im Export: ${fehler}`);
  }
  return { abschluesse: tage.length, belege: tage.reduce((summe, t) => summe + t.bons.length, 0), hinweise };
}

const LIESMICH = (kasse: string, von: string, bis: string, test: boolean) =>
  `${test ? "TESTKASSE: Die Belege in diesem Export sind keine echten Verkäufe.\r\n\r\n" : ""}Aufzeichnungen der Kasse ${kasse}
vom ${datumDeutsch(von)} bis ${datumDeutsch(bis)}

dsfinvk/  Export nach DSFinV-K 2.4: 20 CSV-Dateien, beschrieben in index.xml
tse/      Aufzeichnungen der Technischen Sicherheitseinrichtung (TAR nach BSI TR-03153)

pruefsummen.sha256 nennt die SHA-256 jeder Datei.
`.replace(/\r?\n/g, "\r\n");

export async function finanzamtPaket(input: Exportzeitraum, jetzt = new Date()): Promise<{ filename: string; strom: AsyncGenerator<Uint8Array> }> {
  const { kasseId, von, bis } = zeitraumSchema.parse(input);
  const { kasse, tse } = await ladeKasse(kasseId);
  const tage = await ladePrueftage(await abschluesseVon(kasseId, von, bis));
  if (tage.length === 0) throw new LadenkasseError("In diesem Zeitraum hat die Kasse keinen Abschluss.");
  const firma = tage.at(-1)!.tag.stammdaten.firma;
  const alleTse = await ladeTseVon(tage);
  const dateien = dsfinvkExport(
    firma,
    tage.map((tag) => dsfinvkTag(tag, alleTse)),
  );
  const { sicherungen } = await sicherungenZu(tage);
  const test = tse.umgebung !== "echt";
  const text = (path: string, inhalt: string): ArchiveFile => ({ path, content: new TextEncoder().encode(inhalt), compress: true });
  async function* inhalt(): AsyncGenerator<ArchiveFile> {
    yield text("LIESMICH.txt", LIESMICH(`${kasse.name} (${kasse.seriennummer})`, von, bis, test));
    for (const [name, csv] of dateien) yield text(`dsfinvk/${name}`, csv);
    for (const { filename, sha256 } of sicherungen) yield { path: `tse/${filename}`, content: await loadFile(sha256), compress: true };
  }
  return { filename: `${test ? "TEST-" : ""}Kasse-${kasse.seriennummer}-${von}-${bis}.zip`, strom: zipArchive(inhalt(), jetzt) };
}
