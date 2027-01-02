import { DSFINVK_DTD, DSFINVK_DTD_DATEI } from "./dtd.ts";
import { dsfinvkIndexXml, felderVon, ZERTIFIKAT_FELDER, ZERTIFIKAT_JE_FELD, zertifikatFeld } from "./index-xml.ts";
import { DSFINVK_DATEIEN, type DsfinvkAbschluss, type DsfinvkDatei, type DsfinvkFeld, type DsfinvkZeile } from "./tabellen.ts";

/*
 * Schreibt den Export einer Kasse nach DSFinV-K 2.4: 20 CSV-Dateien, die index.xml mit ihrer Beschreibung und deren DTD.
 * Alle 20 gehören dazu, auch eine ohne Zeilen.
 */

/** Zeilen eines Kassenabschlusses. Kasse, Zeitpunkt und Nummer setzt der Export selbst davor */
export type DsfinvkZeilen = { [D in DsfinvkDatei]?: readonly DsfinvkZeile<D>[] };

export interface DsfinvkKassentag {
  abschluss: DsfinvkAbschluss;
  zeilen: DsfinvkZeilen;
  /** Zertifikat je TSE_ID, Base64 ohne Umbrüche; der Export verteilt es auf die Felder */
  zertifikate: ReadonlyMap<number, string>;
}

type Werte = Readonly<Record<string, string | number | undefined>>;

/** Ganze Zahl in Hundertstel oder Tausendstel → „1234,56“, ohne Tausenderpunkte */
function zahl(wert: number, nachkommastellen: number): string {
  if (!Number.isSafeInteger(wert)) throw new RangeError(`Keine ganze Zahl: ${wert}`);
  if (nachkommastellen === 0) return String(wert);
  const ziffern = String(Math.abs(wert)).padStart(nachkommastellen + 1, "0");
  return `${wert < 0 ? "-" : ""}${ziffern.slice(0, -nachkommastellen)},${ziffern.slice(-nachkommastellen)}`;
}

/** Beträge stehen auf den Cent genau da; fünf Stellen in der index.xml sind nur die Obergrenze */
const geschriebeneStellen = (stellen: number) => (stellen === 5 ? 2 : stellen);

function feldwert([name, , art]: DsfinvkFeld, werte: Werte): string {
  const wert = werte[name];
  if (wert === undefined) return "";
  if (typeof wert === "number") return zahl(wert, "text" in art ? 0 : geschriebeneStellen(art.stellen));
  // Umbrüche innerhalb eines Feldes lesen nicht alle Prüfprogramme
  const einzeilig = wert.replace(/\s*[\r\n]+\s*/g, " ").trim();
  const text = "text" in art ? einzeilig.slice(0, art.text) : einzeilig;
  return text === "" ? "" : `"${text.replaceAll('"', '""')}"`;
}

const zeile = (felder: readonly string[]) => `${felder.join(";")}\r\n`;

const zertifikatTeile = (zertifikat: string): string[] => zertifikat.match(new RegExp(`.{1,${ZERTIFIKAT_JE_FELD}}`, "g")) ?? [];

function zeilenVon(datei: DsfinvkDatei, tag: DsfinvkKassentag): Werte[] {
  const zeilen = (tag.zeilen[datei] ?? []) as readonly Werte[];
  return zeilen.map((z) => ({
    ...z,
    ...tag.abschluss,
    ...(datei === "tse" ? Object.fromEntries(zertifikatTeile(tag.zertifikate.get(z.TSE_ID as number) ?? "").map((teil, i) => [zertifikatFeld(i), teil])) : {}),
  }));
}

/** Dateiname → Inhalt, in der Reihenfolge der index.xml */
export function dsfinvkExport(firma: { name: string; ort: string }, tage: readonly DsfinvkKassentag[]): Map<string, string> {
  const laengstes = Math.max(0, ...tage.flatMap((tag) => [...tag.zertifikate.values()].map((z) => zertifikatTeile(z).length)));
  if (laengstes > ZERTIFIKAT_FELDER.hoechstens) throw new RangeError("Das Zertifikat der TSE ist zu lang für den Export.");
  const zertifikatFelder = Math.max(ZERTIFIKAT_FELDER.mindestens, laengstes);
  const dateien = DSFINVK_DATEIEN.map((datei): [string, string] => {
    const felder = felderVon(datei, zertifikatFelder);
    const inhalt = tage.flatMap((tag) => zeilenVon(datei, tag).map((werte) => zeile(felder.map((feld) => feldwert(feld, werte)))));
    return [`${datei}.csv`, zeile(felder.map(([name]) => name)) + inhalt.join("")];
  });
  return new Map([["index.xml", dsfinvkIndexXml(firma, zertifikatFelder)], [DSFINVK_DTD_DATEI, DSFINVK_DTD], ...dateien]);
}
