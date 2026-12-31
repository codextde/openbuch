import type { DlsFeld } from "@haben/core";
import { beschreibungXml, DTD_DATEI, type SpaltenTyp } from "@speicherstadt/gobd-kern/beschreibung";
import { type ArchiveFile, zipArchive } from "./export-zip.ts";
import { GDPDU_DTD } from "./gdpdu-dtd.ts";

/* Datenbestand der Digitalen LohnSchnittstelle: Unterverzeichnis je Jahr mit den Dateien, index.xml und der DTD des Beschreibungsstandards */

export interface DlsDatenbestand {
  jahr: number;
  lieferant: { name: string; ort: string; kommentar: string };
  medium: string;
  tabellen: { path: string; name: string; felder: readonly DlsFeld[]; csv: string }[];
}

const spaltenTyp = ({ name, typ }: DlsFeld): { name: string; typ: SpaltenTyp } => ({
  name,
  typ: typ === "t" || typ === "z" ? { art: "text" } : typ === "d" ? { art: "datum" } : { art: "zahl", nachkommastellen: Number(typ) },
});

export function dlsZip(d: DlsDatenbestand, now: Date): AsyncGenerator<Uint8Array> {
  const index = beschreibungXml({
    lieferant: d.lieferant,
    medium: d.medium,
    tabellen: d.tabellen.map(({ path, name, felder }) => ({ path, name, beschreibung: `${name} ${d.jahr}`, spalten: felder.map(spaltenTyp) })),
    // Die DLS verlangt TT.MM.JJJJ, das Archiv schreibt JJJJ-MM-TT
  }).replaceAll("<Format>YYYY-MM-DD</Format>", "<Format>DD.MM.YYYY</Format>");
  const text = new TextEncoder();
  const inhalt = [...d.tabellen.map(({ path, csv }) => [path, csv] as const), [DTD_DATEI, GDPDU_DTD] as const, ["index.xml", index] as const];
  async function* eintraege(): AsyncGenerator<ArchiveFile> {
    for (const [datei, content] of inhalt) yield { path: `${d.jahr}/${datei}`, content: text.encode(content), compress: true };
  }
  return zipArchive(eintraege(), now, { pruefsummen: false });
}
