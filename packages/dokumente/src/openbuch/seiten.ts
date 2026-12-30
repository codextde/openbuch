import { degrees, PDFDocument, PDFName } from "pdf-lib";

/* Aus Seiten mehrerer PDFs und Bilder ein PDF zusammenstellen. Fremde Dateien liest pdf-lib nur im eigenen Prozess der App. */

export interface Seitenquelle {
  bytes: Uint8Array;
  /** Andere Bildformate wandelt der Aufrufer vorher um */
  art: "pdf" | "jpeg" | "png";
}

export interface SeiteAusQuelle {
  /** Stelle in der Liste der Quellen, ab 0 */
  quelle: number;
  /** Seite der Quelle, ab 1; ein Bild hat eine */
  seite: number;
  /** Im Uhrzeigersinn, zusätzlich zur Drehung, die die Seite schon hat */
  drehung: 0 | 90 | 180 | 270;
}

/** DIN A4 in Punkt; ein Bild bekommt eine Seite im Hoch- oder Querformat, je nach seiner Form */
const A4 = [595.28, 841.89] as const;
const RAND = 18;

export class SeitenFehler extends Error {}

async function pdfLaden(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (error instanceof Error && /encrypted/i.test(error.message)) throw new SeitenFehler("Ein PDF ist geschützt; seine Seiten lassen sich nicht übernehmen.");
    throw new SeitenFehler("Ein PDF ist beschädigt; seine Seiten lassen sich nicht übernehmen.");
  }
}

async function bildSeite(ziel: PDFDocument, { bytes, art }: Seitenquelle) {
  const bild = await (art === "png" ? ziel.embedPng(bytes) : ziel.embedJpg(bytes)).catch(() => {
    throw new SeitenFehler("Ein Bild ist beschädigt und lässt sich nicht übernehmen.");
  });
  const [breite, hoehe] = bild.width > bild.height ? [A4[1], A4[0]] : A4;
  const { width, height } = bild.scaleToFit(breite - 2 * RAND, hoehe - 2 * RAND);
  const seite = ziel.addPage([breite, hoehe]);
  seite.drawImage(bild, { x: (breite - width) / 2, y: (hoehe - height) / 2, width, height });
  return seite;
}

export async function seitenZusammenstellen(quellen: readonly Seitenquelle[], seiten: readonly SeiteAusQuelle[]): Promise<Uint8Array> {
  if (seiten.length === 0) throw new SeitenFehler("Es bleibt keine Seite übrig.");
  const ziel = await PDFDocument.create();
  const geladen = new Map<number, PDFDocument>();
  for (const { quelle: nr, seite: nummer, drehung } of seiten) {
    const quelle = quellen[nr];
    if (!quelle) throw new SeitenFehler("Eine Seite gehört zu keiner Datei.");
    if (quelle.art !== "pdf") {
      if (nummer !== 1) throw new SeitenFehler("Ein Bild hat nur eine Seite.");
      (await bildSeite(ziel, quelle)).setRotation(degrees(drehung));
      continue;
    }
    const pdf = geladen.get(nr) ?? (await pdfLaden(quelle.bytes));
    geladen.set(nr, pdf);
    if (nummer < 1 || nummer > pdf.getPageCount()) throw new SeitenFehler(`Die Datei hat keine Seite ${nummer}.`);
    const [seite] = await ziel.copyPages(pdf, [nummer - 1]);
    seite!.setRotation(degrees((seite!.getRotation().angle + drehung) % 360));
    ziel.addPage(seite);
  }
  return ziel.save();
}

/** Das PDF eines Belegs unverändert, dahinter alle Seiten der Dateien in ihrer Reihenfolge; ein Bild bekommt eine Seite */
export async function dateienAnhaengen(haupt: Uint8Array, quellen: readonly Seitenquelle[]): Promise<Uint8Array> {
  const ziel = await pdfLaden(haupt);
  for (const quelle of quellen) {
    if (quelle.art !== "pdf") {
      await bildSeite(ziel, quelle);
      continue;
    }
    const pdf = await pdfLaden(quelle.bytes);
    for (const seite of await ziel.copyPages(pdf, pdf.getPageIndices())) {
      // Die Auszeichnung der Seite verweist auf den Strukturbaum ihres eigenen Dokuments
      seite.node.delete(PDFName.of("StructParents"));
      ziel.addPage(seite);
    }
  }
  return ziel.save({ addDefaultPage: false });
}
