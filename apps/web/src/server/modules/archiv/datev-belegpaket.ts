import { createHash } from "node:crypto";
import { type DatevBelegsatz, datevBelegsatzXml, type DatevDokument, datevDocumentXml, DATEV_PAKET, datevPakete, type PaketTeil } from "@haben/import";
import { ladeDatevOptionen, DatevExportError } from "../auswertungen/index.ts";
import { type PaketAuswahl, type PaketBeleg, nimmtDatevAn, paketBelege } from "./datev-belegpaket-quellen.ts";
import { belegsaetzeDerBelege, belegsaetzeDerRechnungen, belegsatzVorgaben } from "./datev-belegsatz.ts";
import { safeName, uniquePath } from "./export-paths.ts";
import { type ArchiveFile, toReadableStream, zipArchive } from "./export-zip.ts";

/*
 * Belegbilder als ZIP für DATEV Belegtransfer (packages/import/src/datev-belege.ts). Erst der Plan mit Größe, Aufteilung und
 * allem, was nicht mitgeht, dann je Teil ein Download. Die Originale bleiben, wie sie sind: nichts wird umgewandelt oder
 * verkleinert.
 */

export interface PaketProblem {
  id: string;
  art: PaketBeleg["art"];
  text: string;
}

export interface DatevPaketPlan {
  /** Belege mit Datei in allen Teilen */
  belege: number;
  teile: PaketTeil[];
  /** Belege, die nicht oder ohne Bild mitgehen */
  probleme: PaketProblem[];
  /** Ändert sich mit der Auswahl; der Download prüft, dass die Teile noch zum Plan passen */
  stand: string;
}

const MB = 1024 * 1024;

const bezeichnung = ({ art, nummer, name }: PaketBeleg) =>
  [art === "rechnung" ? "Rechnung" : art === "beleg" ? "Beleg" : art === "kasse" ? "Kassenbeleg" : "Beleg zur Bankbuchung", nummer || (name && `„${name}“`)]
    .filter(Boolean)
    .join(" ");

/** Warum DATEV die Datei nicht nimmt; null, wenn sie mitgeht */
function dateiProblem({ endung, bytes }: { endung: string; bytes: number }): string | null {
  if (!nimmtDatevAn(endung)) return `Das Format ${endung.toUpperCase()} nimmt DATEV nicht an.`;
  if (bytes > DATEV_PAKET.dateiMb * MB) return `Die Datei ist größer als ${DATEV_PAKET.dateiMb} MB, mehr nimmt DATEV je Datei nicht an.`;
  return null;
}

function geprueft(belege: readonly PaketBeleg[], modus: PaketAuswahl["modus"]) {
  const zeilen = belege.map((beleg) => {
    const dateien = beleg.dateien.filter((d) => dateiProblem(d) === null);
    const grund = beleg.dateien.length === 0 ? "Keine Datei gespeichert." : beleg.dateien.map(dateiProblem).find((p) => p !== null);
    return { beleg: { ...beleg, dateien }, grund };
  });
  return {
    // Mit Buchungsvorschlag geht eine Rechnung auch ohne Bild mit, ihre Daten reichen DATEV
    belege: zeilen
      .filter((z) => z.beleg.dateien.length > 0 || (modus === "vorschlag" && (z.beleg.art === "rechnung" || z.beleg.art === "beleg")))
      .map((z) => z.beleg),
    probleme: zeilen.flatMap((z) => (z.grund ? [{ id: z.beleg.id, art: z.beleg.art, text: `${bezeichnung(z.beleg)}: ${z.grund}` }] : [])),
  };
}

/** Platz für die Belegsatzdatei neben dem Bild */
const BELEGSATZ_BYTES = 3000;
const groesse = (beleg: PaketBeleg) => beleg.dateien.reduce((s, d) => s + d.bytes, BELEGSATZ_BYTES);

async function auswahl(wahl: PaketAuswahl) {
  const { belege, probleme } = geprueft(await paketBelege(wahl), wahl.modus);
  const stand = createHash("sha256")
    .update(JSON.stringify(belege.map((b) => [b.id, b.dateien.map((d) => d.bytes)])))
    .digest("hex")
    .slice(0, 16);
  return { belege, probleme, stand };
}

export async function datevPaketPlan(wahl: PaketAuswahl): Promise<DatevPaketPlan> {
  const { belege, probleme, stand } = await auswahl(wahl);
  const { paketMb } = await ladeDatevOptionen();
  return { belege: belege.length, teile: datevPakete(belege.map(groesse), paketMb * MB), probleme, stand };
}

const ORDNER: Record<PaketBeleg["art"], string> = { rechnung: "Ausgangsrechnungen", beleg: "Eingangsrechnungen", direktbuchung: "Bank", kasse: "Kasse" };
/** Kategorie, Ordner und Register in Belege online, im Paket wie bei der direkten Übertragung */
export const belegablage = ({ art, datum }: Pick<PaketBeleg, "art" | "datum">): [string, string, string] => [
  ...(["OpenBuch", ORDNER[art], datum.slice(0, 7).replace("-", "/")] as const),
];
const RICHTUNG: Record<PaketBeleg["art"], DatevDokument["richtung"]> = { rechnung: "ausgang", beleg: "eingang", direktbuchung: null, kasse: null };

async function saetze(belege: readonly PaketBeleg[], wahl: PaketAuswahl): Promise<Map<string, DatevBelegsatz>> {
  if (wahl.modus === "stapel") return new Map();
  const vorgaben = await belegsatzVorgaben(wahl.year);
  const ids = (art: PaketBeleg["art"]) => belege.filter((b) => b.art === art).map((b) => b.id);
  const [eingang, ausgang] = await Promise.all([belegsaetzeDerBelege(ids("beleg"), vorgaben), belegsaetzeDerRechnungen(ids("rechnung"), vorgaben)]);
  return new Map([...eingang, ...ausgang]);
}

async function* paketDateien(belege: readonly PaketBeleg[], wahl: PaketAuswahl, now: Date): AsyncGenerator<ArchiveFile> {
  const vergeben = new Set<string>(["document.xml"]);
  const belegsaetze = await saetze(belege, wahl);
  const dokumente: DatevDokument[] = [];
  for (const beleg of belege) {
    const stamm = uniquePath(vergeben, `${beleg.datum}_${safeName(beleg.nummer || beleg.name, 40, "Beleg")}_${beleg.id.slice(0, 8)}`);
    const namen: string[] = [];
    for (const datei of beleg.dateien) {
      const inhalt = await datei.laden().catch((error: unknown) => {
        console.error("DATEV-Belegpaket: Datei nicht lesbar", error);
        return null;
      });
      if (!inhalt) continue;
      const path = uniquePath(vergeben, `${stamm}.${datei.endung}`);
      namen.push(path);
      yield { path, content: inhalt, compress: datei.endung === "xml" };
    }
    const satz = belegsaetze.get(beleg.id);
    const xml = satz && datevBelegsatzXml(satz);
    const datenDatei = xml ? uniquePath(vergeben, `${stamm}_Daten.xml`) : null;
    if (xml && datenDatei) yield { path: datenDatei, content: new TextEncoder().encode(xml), compress: true };
    if (namen.length === 0 && !datenDatei) continue;
    dokumente.push({
      guid: beleg.id,
      richtung: RICHTUNG[beleg.art],
      dateien: namen,
      notiz: [beleg.nummer, beleg.name].filter(Boolean).join(" "),
      ablage: belegablage(beleg),
      ...(datenDatei ? { belegsatz: { datei: datenDatei, monat: beleg.datum.slice(0, 7) } } : {}),
      archiv: wahl.modus === "stapel",
    });
  }
  if (dokumente.length === 0) throw new DatevExportError("Keine Datei dieses Pakets ist lesbar.");
  yield {
    path: "document.xml",
    content: new TextEncoder().encode(datevDocumentXml(dokumente, { erzeugt: now, beschreibung: "Belege aus OpenBuch" })),
    compress: true,
  };
}

export interface PaketTeilWahl extends PaketAuswahl {
  /** Ein Teil aus dem Plan; ohne Angabe alles, was gerade in der Auswahl ist */
  teil?: { von: number; bis: number; stand: string } | undefined;
}

export async function datevPaket(wahl: PaketTeilWahl, now = new Date()): Promise<{ strom: ReadableStream<Uint8Array>; filename: string }> {
  const { belege, stand } = await auswahl(wahl);
  if (wahl.teil && stand !== wahl.teil.stand) throw new DatevExportError("Die Belege im Zeitraum haben sich geändert. Stell das Paket neu zusammen.");
  const teil = belege.slice(wahl.teil?.von, wahl.teil?.bis);
  if (teil.length === 0) throw new DatevExportError("In diesem Zeitraum gibt es keine Belege mit Datei.");
  return { strom: toReadableStream(zipArchive(paketDateien(teil, wahl, now), now, { pruefsummen: false })), filename: paketName(wahl, belege.length) };
}

function paketName({ year, zeitraum, modus, nachbuchungen, teil }: PaketTeilWahl, alle: number): string {
  const teile = [
    modus === "stapel" ? "Belege" : "Belege-mit-Vorschlag",
    zeitraum ? `${year}-${zeitraum.replace(/^m(\d+)$/, (_, m: string) => m.padStart(2, "0")).toUpperCase()}` : String(year),
    nachbuchungen ? "Nachbuchungen" : null,
    !teil || (teil.von === 0 && teil.bis >= alle) ? null : `${teil.von + 1}-bis-${teil.bis}`,
  ];
  return `${teile.filter(Boolean).join("_")}.zip`;
}
