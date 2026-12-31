import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFPage, PDFRef, PDFString } from "pdf-lib";
import type { LetterheadOptions } from "@haben/core";

export { pruefeBriefpapierPdf } from "./briefpapier-pdf-pruefung.ts";
export type { BriefpapierPruefung } from "./briefpapier-pdf-pruefung.ts";

const name = (value: string) => PDFName.of(value);
const lookupDict = (dict: PDFDict | undefined, key: string): PDFDict | undefined => dict?.lookupMaybe(name(key), PDFDict);

type Punkt = { x: number; y: number };

function drehePunkt(punkt: Punkt, crop: { x: number; y: number; width: number; height: number }, winkel: number): Punkt {
  const rechts = crop.x + crop.width;
  const oben = crop.y + crop.height;
  switch (winkel) {
    case 90:
      return { x: punkt.y - crop.y, y: rechts - punkt.x };
    case 180:
      return { x: rechts - punkt.x, y: oben - punkt.y };
    case 270:
      return { x: oben - punkt.y, y: punkt.x - crop.x };
    default:
      return { x: punkt.x - crop.x, y: punkt.y - crop.y };
  }
}

function kopiereDruckbareLinks(
  quelle: PDFDocument,
  quelleSeite: ReturnType<PDFDocument["addPage"]>,
  zielSeite: ReturnType<PDFDocument["addPage"]>,
  crop: { x: number; y: number; width: number; height: number },
  winkel: number,
  scale: number,
  x: number,
  y: number,
): void {
  const annots = quelleSeite.node.Annots();
  for (const [, reference] of annots?.asArray().entries() ?? []) {
    const annot = quelle.context.lookup(reference, PDFDict);
    const rect = annot.lookupMaybe(PDFName.of("Rect"), PDFArray);
    const action = lookupDict(annot, "A");
    const uriObject = action?.get(PDFName.of("URI"));
    const uri = uriObject instanceof PDFString || uriObject instanceof PDFHexString ? uriObject.decodeText() : undefined;
    if (rect?.size() !== 4 || !uri || !/^(https?:|mailto:)/i.test(uri)) continue;
    const [x1, y1, x2, y2] = rect.asArray().map((value) => quelle.context.lookup(value, PDFNumber).asNumber());
    const ecken = [
      drehePunkt({ x: x1!, y: y1! }, crop, winkel),
      drehePunkt({ x: x1!, y: y2! }, crop, winkel),
      drehePunkt({ x: x2!, y: y1! }, crop, winkel),
      drehePunkt({ x: x2!, y: y2! }, crop, winkel),
    ];
    const minX = Math.min(...ecken.map((punkt) => punkt.x));
    const minY = Math.min(...ecken.map((punkt) => punkt.y));
    const maxX = Math.max(...ecken.map((punkt) => punkt.x));
    const maxY = Math.max(...ecken.map((punkt) => punkt.y));
    const mediaBox = zielSeite.getMediaBox();
    const copied = zielSeite.doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [mediaBox.x + x + minX * scale, mediaBox.y + y + minY * scale, mediaBox.x + x + maxX * scale, mediaBox.y + y + maxY * scale],
      Border: [0, 0, 0],
      F: 4,
      A: { S: "URI", URI: PDFHexString.fromText(uri) },
    });
    zielSeite.node.addAnnot(zielSeite.doc.context.register(copied));
  }
}

/** Welche Seiten des Belegs welche Seite des Briefpapiers bekommen */
export interface BriefpapierSeiten extends Pick<LetterheadOptions, "backgroundPages"> {
  /** Folgeseiten auf Seite 2 der Datei; hat sie nur eine, gilt backgroundPages */
  zweiteSeite?: boolean;
}

/** Eine Seite des Briefpapiers, eingebettet und aufgerichtet */
async function einbetten(ziel: PDFDocument, seite: PDFPage) {
  const crop = seite.getCropBox();
  const winkel = ((seite.getRotation().angle % 360) + 360) % 360;
  if (![0, 90, 180, 270].includes(winkel)) throw new Error("Das PDF-Briefpapier hat eine ungültige Seitendrehung.");
  const transformationsmatrix: [number, number, number, number, number, number] =
    winkel === 90
      ? [0, -1, 1, 0, -crop.y, crop.x + crop.width]
      : winkel === 180
        ? [-1, 0, 0, -1, crop.x + crop.width, crop.y + crop.height]
        : winkel === 270
          ? [0, 1, -1, 0, crop.y + crop.height, -crop.x]
          : [1, 0, 0, 1, -crop.x, -crop.y];
  const eingebettet = await ziel.embedPage(
    seite,
    { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height },
    transformationsmatrix,
  );
  if (!eingebettet) throw new Error("Das PDF-Briefpapier enthält keine einbindbare Seite.");
  const groesse = { width: winkel % 180 === 0 ? crop.width : crop.height, height: winkel % 180 === 0 ? crop.height : crop.width };
  return { seite, crop, winkel, eingebettet, groesse };
}

/** Legt Seiten des Briefpapiers unter Typsts Seiten; eigene Layouts durchlaufen denselben Nachbearbeitungsschritt. */
export async function briefpapierUnterlegen(pdf: Uint8Array, briefpapier: Uint8Array, options?: BriefpapierSeiten): Promise<Uint8Array> {
  const ziel = await PDFDocument.load(pdf, { updateMetadata: false });
  const quelle = await PDFDocument.load(briefpapier, { updateMetadata: false });
  const [ersteSeite, zweiteSeite] = quelle.getPages();
  if (!ersteSeite) throw new Error("Das PDF-Briefpapier enthält keine einbindbare Seite.");
  const seiten = ziel.getPages();
  const erste = await einbetten(ziel, ersteSeite);
  const eigene = options?.zweiteSeite && zweiteSeite && seiten.length > 1 ? await einbetten(ziel, zweiteSeite) : undefined;
  const folge = eigene ?? (options?.backgroundPages === "alle" ? erste : undefined);

  for (const [index, seite] of seiten.entries()) {
    const blatt = index === 0 ? erste : folge;
    if (!blatt) continue;
    const { groesse: quellengroesse, crop, winkel } = blatt;
    const zielgroesse = seite.getSize();
    const zielseite = seite.getMediaBox();
    const scale = Math.min(zielgroesse.width / quellengroesse.width, zielgroesse.height / quellengroesse.height);
    const width = quellengroesse.width * scale;
    const height = quellengroesse.height * scale;
    const x = (zielgroesse.width - width) / 2;
    const y = (zielgroesse.height - height) / 2;
    const positionX = zielseite.x + x;
    const positionY = zielseite.y + y;
    const resourceName = seite.node.newXObject("Briefpapier", blatt.eingebettet.ref);
    const stream = ziel.context.register(
      ziel.context.stream(
        new TextEncoder().encode(
          `q ${zielseite.x} ${zielseite.y} ${zielseite.width} ${zielseite.height} re W n\nq ${scale} 0 0 ${scale} ${positionX} ${positionY} cm\n${resourceName} Do\nQ\nQ`,
        ),
      ),
    );
    const contents = seite.node.Contents();
    if (contents instanceof PDFArray) contents.insert(0, stream);
    else if (contents) {
      const originalStream = contents instanceof PDFRef ? contents : ziel.context.register(contents);
      seite.node.set(PDFName.of("Contents"), ziel.context.obj([stream, originalStream]));
    } else seite.node.set(PDFName.of("Contents"), ziel.context.obj([stream]));

    kopiereDruckbareLinks(quelle, blatt.seite, seite, crop, winkel, scale, x, y);
  }
  return ziel.save({ useObjectStreams: false });
}
