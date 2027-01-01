import type { NodeCompiler, NodeTypstDocument } from "@myriaddreamin/typst-ts-node-compiler";
import type { berichtPdfData } from "../bericht.ts";
import { compileTo, exportPdf, KEEP_PDF } from "../typst-compiler.ts";
import { PdfVerbund } from "./pdf-verbinden.ts";

/*
 * Setzt eine Auswertung (templates/bericht.typ) in Teilen, damit ein Journal mit 20.000 Zeilen nicht mehr Speicher braucht
 * als eines mit 500: Typst hält je Zelle rund 12 KB, bis das ganze PDF fertig ist. Geschnitten wird nur, wo ohnehin eine
 * Seite endet, man sieht es dem PDF also nicht an. Erst sucht ein Lauf ohne PDF diese Stellen, dann stehen Seitenzahl und
 * Zahl aller Seiten fest, und jeder Teil kommt fertig an das Ergebnis (pdf-verbinden.ts).
 */

export type BerichtDaten = ReturnType<typeof berichtPdfData>;
type Tabelle = BerichtDaten["tabellen"][number];

/** So viele Zellen setzt ein Lauf; gemessen belegt der Prozess damit höchstens 350 MB, mit dreimal so vielen 520 MB */
const ZELLEN = 4_000;
/** Ab hier zählt ein Text wie mehrere Zellen */
const ZEICHEN_JE_ZELLE = 40;
/** So viele Zeilen am Ende eines Laufs melden ihre Seite; auf eine Seite passen keine 70 */
const GEMELDET = 150;
/** Längere Texte lässt die Vorlage über die Seite umbrechen */
const UMBRUCH_AB = 300;

/** Eine Zeile, oder eine Tabelle ohne Zeilen */
interface Stelle {
  tabelle: number;
  zeile: number;
  gewicht: number;
  umbruch: boolean;
}

interface Teil {
  von: number;
  bis: number;
  seiten: number;
}

const stellen = (tabellen: Tabelle[]): Stelle[] =>
  tabellen.flatMap(({ spalten, zeilen }, tabelle) =>
    (zeilen.length > 0 ? zeilen : [{ zellen: [] }]).map(({ zellen }, zeile) => ({
      tabelle,
      zeile,
      gewicht: zellen.reduce((summe, text) => summe + 1 + Math.floor(text.length / ZEICHEN_JE_ZELLE), zeile === 0 ? spalten.length + 2 : 0),
      umbruch: zellen.some((text) => text.length > UMBRUCH_AB),
    })),
  );

/** Die Stellen ab von bis vor bis; der Rest einer Tabelle beginnt ohne Überschrift, und die Zeilen ab marken melden ihre Seite */
function ausschnitt(daten: BerichtDaten, alle: Stelle[], { von, bis }: Omit<Teil, "seiten">, marken = bis) {
  const tabellen: (Tabelle & { fortsetzung?: true; marke?: number })[] = [];
  alle.slice(von, bis).forEach(({ tabelle, zeile }, i) => {
    const quelle = daten.tabellen[tabelle]!;
    const marke = von + i >= marken ? { marke: von + i } : {};
    if (i === 0 || zeile === 0) tabellen.push({ ...quelle, zeilen: [], ...(zeile > 0 ? { titel: null, fortsetzung: true } : {}) });
    const ziel = tabellen.at(-1)!;
    if (quelle.zeilen.length > 0) ziel.zeilen.push({ ...quelle.zeilen[zeile]!, ...marke });
    else Object.assign(ziel, marke);
  });
  return { ...daten, erster: von === 0, tabellen, ...(bis < alle.length ? { hinweise: [], unterschriften: [] } : {}) };
}

/** Ende eines Laufs ab von nach Zellen; mindestens eine Zeile */
function laufende(alle: Stelle[], von: number): number {
  // let: Summe beim Suchen
  let zellen = 0;
  const voll = alle.findIndex(({ gewicht }, i) => {
    if (i >= von) zellen += gewicht;
    return i > von && zellen > ZELLEN;
  });
  return voll < 0 ? alle.length : voll;
}

/** Die letzte Zeile, mit der eine Seite beginnt, ohne dass die davor umbrechen kann; ohne eine solche bleibt die letzte Seite des Laufs kürzer */
function schnitt(alle: Stelle[], bis: number, marken: [stelle: number, seite: number][], seiten: number): Omit<Teil, "von"> {
  const beginn = marken.findLast(([stelle, seite], i) => i > 0 && marken[i - 1]![1] < seite && !alle[stelle - 1]!.umbruch);
  return beginn ? { bis: beginn[0], seiten: beginn[1] - 1 } : { bis, seiten };
}

/** Typst gibt den Speicher eines Dokuments erst frei, wenn es eingesammelt ist und der Prozess einmal Luft hatte */
async function raeumeAuf(): Promise<void> {
  (globalThis as { Bun?: { gc: (sofort: boolean) => void } }).Bun?.gc(true);
  await new Promise((fertig) => setTimeout(fertig, 1));
}

/** Das PDF/A-3b einer Auswertung; main ist templates/bericht.typ, daten wie aus berichtPdfData mit dem Briefkopf */
export async function berichtInTeilen(typst: NodeCompiler, main: string, daten: BerichtDaten, date: string): Promise<Uint8Array> {
  const setze = async <T>(teil: object, use: (document: NodeTypstDocument) => T): Promise<T> => {
    const ergebnis = compileTo(typst, main, teil, KEEP_PDF, use);
    await raeumeAuf();
    return ergebnis;
  };
  const verbund = new PdfVerbund();
  const alle = stellen(daten.tabellen);
  if (laufende(alle, 0) === alle.length) {
    await setze(daten, (document) => verbund.anfuegen(exportPdf(typst, document, date)));
    return verbund.fertig();
  }

  const teile: Teil[] = [];
  const ende = () => teile.at(-1)?.bis ?? 0;
  while (ende() < alle.length) {
    const von = ende();
    const bis = laufende(alle, von);
    const gefunden = await setze(ausschnitt(daten, alle, { von, bis }, bis < alle.length ? bis - GEMELDET : bis), (document) => {
      const marken = (typst.query(document, { selector: "<marke>" }) as { value: [number, number] }[]).map(({ value }) => value);
      return schnitt(alle, bis, marken, document.numOfPages);
    });
    teile.push({ von, ...gefunden });
  }

  const seitenVor = (n: number) => teile.slice(0, n).reduce((summe, { seiten }) => summe + seiten, 0);
  for (const [n, teil] of teile.entries()) {
    const seiten = { davor: seitenVor(n), gesamt: seitenVor(teile.length) };
    await setze({ ...ausschnitt(daten, alle, teil), seiten }, (document) => {
      if (document.numOfPages !== teil.seiten) throw new Error(`Ein Teil hat ${document.numOfPages} statt ${teil.seiten} Seiten.`);
      verbund.anfuegen(exportPdf(typst, document, date));
    });
  }
  return verbund.fertig();
}
