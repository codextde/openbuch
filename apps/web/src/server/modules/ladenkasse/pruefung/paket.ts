import { addMonthsAnchored, datumDeutsch } from "@haben/core";
import { dsfinvkExport } from "@haben/import";
import { z } from "zod";
import { fehlertext } from "../../../fehlertext.ts";
import { loadFile } from "../../../storage.ts";
import { type ArchiveFile, zipArchive } from "../../archiv/index.ts";
import { ladeKasse } from "../ablauf/lesen.ts";
import { LadenkasseError } from "../fehler.ts";
import { besonderheiten, type Besonderheit, type Zeitraum } from "./besonderheiten.ts";
import { dsfinvkTag } from "./dsfinvk.ts";
import { abschluesseVon, ladePrueftage, ladeTseVon, type Prueftag } from "./lesen.ts";
import { type SicherungRow, sicherungenFuer, sichereTse } from "./sichern.ts";

/*
 * „Für das Finanzamt“: alle Aufzeichnungen einer Kasse in einem Zeitraum als ZIP, mit dem Export nach DSFinV-K und den
 * Aufzeichnungen der TSE als TAR (§ 4 KassenSichV, AEAO zu § 146a, Nr. 2.3). Was fehlt oder auffällt, steht in LIESMICH.txt.
 */

const AUFZEICHNUNGEN = "Aufzeichnungen der TSE";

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
  besonderheiten: Besonderheit[];
}

/** Tage, Aufzeichnungen der TSE und was dazu zu sagen ist; Seite und Datei zeigen dasselbe */
async function sammle({ kasseId, von, bis }: z.output<typeof zeitraumSchema>) {
  const { kasse, tse } = await ladeKasse(kasseId);
  const tage = await ladePrueftage(await abschluesseVon(kasseId, von, bis));
  const [aufzeichnungen, alleTse, auffaellig] = await Promise.all([sicherungenZu(tage), ladeTseVon(tage), besonderheiten(kasse, { von, bis })]);
  const fehlend = aufzeichnungen.fehlt.map(
    (id) => `Die neuesten Aufzeichnungen der TSE „${alleTse.get(id)!.name}“ liegen noch nicht im Archiv und fehlen in diesem Export.`,
  );
  return {
    kasse,
    tse,
    tage,
    alleTse,
    ...aufzeichnungen,
    besonderheiten: [...(fehlend.length > 0 ? [{ titel: AUFZEICHNUNGEN, zeilen: fehlend }] : []), ...auffaellig],
  };
}

/** Holt vor dem Herunterladen, was der TSE noch fehlt, und sagt, was nicht im Export stehen wird */
export async function bereiteExportVor(actor: string, input: Exportzeitraum, jetzt = new Date()): Promise<Exportvorschau> {
  const zeitraum = zeitraumSchema.parse(input);
  const tage = await ladePrueftage(await abschluesseVon(zeitraum.kasseId, zeitraum.von, zeitraum.bis));
  const gruende: string[] = [];
  for (const tseId of (await sicherungenZu(tage)).fehlt) {
    const fehler = await sichereTse(actor, tseId, undefined, jetzt).then(() => null, fehlertext);
    if (fehler) gruende.push(fehler);
  }
  const { besonderheiten: alle } = await sammle(zeitraum);
  return {
    abschluesse: tage.length,
    belege: tage.reduce((summe, t) => summe + t.bons.length, 0),
    besonderheiten: alle.map((b) => (b.titel === AUFZEICHNUNGEN ? { ...b, zeilen: [...b.zeilen, ...gruende] } : b)),
  };
}

const LIESMICH = (kasse: string, { von, bis }: Zeitraum, { test, mitTse, alle }: { test: boolean; mitTse: boolean; alle: readonly Besonderheit[] }) =>
  [
    ...(test ? ["TESTKASSE: Die Belege in diesem Export sind keine echten Verkäufe.", ""] : []),
    `Aufzeichnungen der Kasse ${kasse}`,
    `vom ${datumDeutsch(von)} bis ${datumDeutsch(bis)}`,
    "",
    "dsfinvk/  Export nach DSFinV-K 2.4: 20 CSV-Dateien, beschrieben in index.xml.",
    "          cash_per_currency.csv nennt das Bargeld in der Kasse nach dem Abschluss.",
    ...(mitTse ? ["tse/      Aufzeichnungen der Technischen Sicherheitseinrichtung (TAR nach BSI TR-03153)"] : []),
    "",
    "pruefsummen.sha256 nennt die SHA-256 jeder Datei.",
    ...alle.flatMap(({ titel, zeilen }) => ["", titel.toUpperCase(), ...zeilen.map((zeile) => `- ${zeile}`)]),
    "",
  ].join("\r\n");

export async function finanzamtPaket(input: Exportzeitraum, jetzt = new Date()): Promise<{ filename: string; strom: AsyncGenerator<Uint8Array> }> {
  const zeitraum = zeitraumSchema.parse(input);
  const { kasse, tse, tage, alleTse, sicherungen, besonderheiten: alle } = await sammle(zeitraum);
  if (tage.length === 0) throw new LadenkasseError("In diesem Zeitraum hat die Kasse keinen Abschluss.");
  const firma = tage.at(-1)!.tag.stammdaten.firma;
  const dateien = dsfinvkExport(
    firma,
    tage.map((tag) => dsfinvkTag(tag, alleTse)),
  );
  const test = tse.umgebung !== "echt";
  const text = (path: string, inhalt: string): ArchiveFile => ({ path, content: new TextEncoder().encode(inhalt), compress: true });
  async function* inhalt(): AsyncGenerator<ArchiveFile> {
    yield text("LIESMICH.txt", LIESMICH(`${kasse.name} (${kasse.seriennummer})`, zeitraum, { test, mitTse: sicherungen.length > 0, alle }));
    for (const [name, csv] of dateien) yield text(`dsfinvk/${name}`, csv);
    for (const { filename, sha256 } of sicherungen) yield { path: `tse/${filename}`, content: await loadFile(sha256), compress: true };
  }
  return { filename: `${test ? "TEST-" : ""}Kasse-${kasse.seriennummer}-${zeitraum.von}-${zeitraum.bis}.zip`, strom: zipArchive(inhalt(), jetzt) };
}
