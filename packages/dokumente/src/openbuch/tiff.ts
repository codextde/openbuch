import { deflateSync } from "node:zlib";
import {
  concatTransformationMatrix,
  degrees,
  drawObject,
  PDFDocument,
  PDFHexString,
  type PDFObject,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
} from "pdf-lib";
import { bitsGedreht, entpacker, ohnePraediktor } from "./tiff-entpacken.ts";
import { istTiff, type Stueck, stuecke, TAG, TiffFehler, tiffSeiten, type Verzeichnis, ZU_GROSS } from "./tiff-lesen.ts";

export { istTiff, TiffFehler };

/*
 * TIFF als PDF, für Ansicht und Auslesung; das Original bleibt am Beleg. Scanner und Faxe schreiben TIFF oft mit mehreren Seiten.
 * Faxdaten (CCITT) und JPEG nimmt ein PDF unverändert auf, alles andere löst OpenBuch auf und packt es verlustfrei neu.
 */

const A4 = [595.28, 841.89] as const;
/** A3 mit 600 dpi hat 70 Millionen Pixel */
const PIXEL_HOECHSTENS = 100_000_000;
/** Bilddaten einer Datei zusammen, damit der Prozess nicht am Speicher scheitert */
const ROH_HOECHSTENS = 400 * 1024 * 1024;

type Dict = Record<string, string | number | boolean | PDFObject | (string | number | PDFObject)[] | Record<string, number | boolean>>;

interface Bild {
  daten: Uint8Array;
  angaben: Dict;
  x: number;
  y: number;
  breite: number;
  hoehe: number;
}

const GRAU = "DeviceGray";

/** Fax: Gruppe 3 und 4 mit ihren Angaben als Parameter des PDF-Filters (ISO 32000-1, 7.4.6) */
function faxBild(v: Verzeichnis, kompression: number, { daten, ...lage }: Stueck): Bild {
  const optionen = v.zahl(TAG.fax3, 0);
  const K = kompression === 4 ? -1 : kompression === 3 && (optionen & 1) === 1 ? 1 : 0;
  return {
    ...lage,
    daten: v.zahl(TAG.bitfolge, 1) === 2 ? bitsGedreht(daten) : daten,
    angaben: {
      ColorSpace: GRAU,
      BitsPerComponent: 1,
      Filter: "CCITTFaxDecode",
      DecodeParms: {
        K,
        Columns: lage.breite,
        Rows: lage.hoehe,
        // „Weiß“ des Faxes ist der Wert 0: bei 1 (min-is-black) heißt 0 schwarz
        BlackIs1: v.zahl(TAG.farbe, 0) === 1,
        EncodedByteAlign: kompression === 2 || (kompression === 3 && (optionen & 4) !== 0),
        EndOfBlock: false,
      },
    },
  };
}

/** JPEG: gemeinsame Tabellen der Datei gehören vor die Daten des Stücks, ohne deren Anfang und Ende */
function jpegBild(v: Verzeichnis, { daten, ...lage }: Stueck): Bild {
  const tabellen = v.liste(TAG.jpegTabellen);
  const ganz = tabellen.length > 4 ? Uint8Array.from([...tabellen.slice(0, -2), ...daten.subarray(2)]) : daten;
  const [kanaele, farbe] = [v.zahl(TAG.kanaele, 1), v.zahl(TAG.farbe, 6)];
  // Vier Kanäle sind nur bei CMYK Druckfarben, sonst Rot, Grün, Blau und Deckkraft; das kann ein PDF nicht aus dem JPEG lesen
  const farbraum = kanaele === 1 ? GRAU : kanaele === 3 && (farbe === 2 || farbe === 6) ? "DeviceRGB" : kanaele === 4 && farbe === 5 ? "DeviceCMYK" : null;
  if (!farbraum) throw new TiffFehler("Dieses TIFF hat ein Farbformat, das OpenBuch nicht liest. Speichere es als PDF und lade es noch einmal hoch.");
  return {
    ...lage,
    daten: ganz,
    angaben: { ColorSpace: farbraum, BitsPerComponent: 8, Filter: "DCTDecode", DecodeParms: { ColorTransform: farbe === 6 ? 1 : 0 } },
  };
}

/** Mischt Durchsichtiges mit Weiß und lässt die übrigen Zusatzkanäle weg */
function ohneZusatz(roh: Uint8Array, kanaele: number, farben: number, art: number): Uint8Array {
  const pixel = roh.length / kanaele;
  const aus = new Uint8Array(pixel * farben);
  // let: je Pixel, bei Millionen davon ohne Hilfsfunktion
  for (let i = 0; i < pixel; i++) {
    const deckung = art === 0 ? 255 : roh[i * kanaele + farben]!;
    // let: je Farbe des Pixels
    for (let k = 0; k < farben; k++) {
      const wert = roh[i * kanaele + k]!;
      // 1: schon mit der Deckung verrechnet, 2: noch nicht
      aus[i * farben + k] = Math.min(255, Math.round(art === 2 ? (wert * deckung) / 255 : wert) + 255 - deckung);
    }
  }
  return aus;
}

const FARBEN: Record<number, number> = { 0: 1, 1: 1, 2: 3, 3: 1, 5: 4 };

function farbangaben(v: Verzeichnis, farbe: number, bits: number): Dict {
  if (farbe === 3) {
    const n = 1 << bits;
    const palette = v.liste(TAG.palette);
    if (palette.length < 3 * n) throw new TiffFehler("Die TIFF-Datei ist beschädigt.");
    // Rot, Grün und Blau stehen in drei Blöcken mit 16 Bit je Wert
    const hex = Array.from({ length: 3 * n }, (_, i) => (palette[(i % 3) * n + Math.floor(i / 3)]! >> 8).toString(16).padStart(2, "0")).join("");
    return { ColorSpace: ["Indexed", "DeviceRGB", n - 1, PDFHexString.of(hex)] };
  }
  if (farbe === 2) return { ColorSpace: "DeviceRGB" };
  if (farbe === 5) return { ColorSpace: "DeviceCMYK" };
  return { ColorSpace: GRAU, ...(farbe === 0 ? { Decode: [1, 0] } : {}) };
}

/** Löst alle Stücke auf und setzt sie zu einem Bild zusammen */
function rohBild(v: Verzeichnis, kompression: number, teile: readonly Stueck[], le: boolean): Bild {
  const entpacke = entpacker(kompression);
  const [breite, hoehe] = [v.zahl(TAG.breite, 0), v.zahl(TAG.hoehe, 0)];
  const [farbe, kanaele, bits] = [v.zahl(TAG.farbe, 1), v.zahl(TAG.kanaele, 1), v.zahl(TAG.bits, 1)];
  const farben = FARBEN[farbe];
  const praediktor = v.zahl(TAG.praediktor, 1);
  if (
    !farben ||
    kanaele < farben ||
    ![1, 2, 4, 8, 16].includes(bits) ||
    v.zahl(TAG.zahlenart, 1) !== 1 ||
    (kanaele > 1 && (bits < 8 || v.zahl(TAG.ebenen, 1) !== 1))
  )
    throw new TiffFehler("Dieses TIFF hat ein Farbformat, das OpenBuch nicht liest. Speichere es als PDF und lade es noch einmal hoch.");
  if (praediktor > 2 || (praediktor === 2 && bits < 8))
    throw new TiffFehler("Dieses TIFF ist auf eine Art gepackt, die OpenBuch nicht liest. Speichere es als PDF.");
  const zeile = Math.ceil((breite * kanaele * bits) / 8);
  const ganz = new Uint8Array(zeile * hoehe);
  for (const { daten, x, y, breite: b, hoehe: h } of teile) {
    const zeileStueck = Math.ceil((b * kanaele * bits) / 8);
    const gedreht = v.zahl(TAG.bitfolge, 1) === 2 ? bitsGedreht(daten) : daten;
    const roh = entpacke(gedreht, zeileStueck * h);
    if (praediktor === 2) ohnePraediktor(roh, zeileStueck, kanaele, bits === 16 ? 16 : 8, le);
    const ab = (x * kanaele * bits) / 8;
    // let: je Bildzeile des Stücks
    for (let n = 0; n < h && y + n < hoehe; n++)
      ganz.set(roh.subarray(n * zeileStueck, n * zeileStueck + Math.min(zeileStueck, zeile - ab)), (y + n) * zeile + ab);
  }
  // Mehr als 8 Bit je Wert sieht man einem Beleg nicht an: das höhere Byte genügt
  const acht = bits === 16 ? ganz.filter((_, i) => i % 2 === (le ? 1 : 0)) : ganz;
  const daten = kanaele > farben ? ohneZusatz(acht, kanaele, farben, v.zahl(TAG.zusatzkanaele, 0)) : acht;
  const tiefe = Math.min(bits, 8);
  return {
    daten: deflateSync(daten),
    angaben: { ...farbangaben(v, farbe, tiefe), BitsPerComponent: tiefe, Filter: "FlateDecode" },
    x: 0,
    y: 0,
    breite,
    hoehe,
  };
}

/** Größe des Blatts in Punkt nach der Auflösung; ohne brauchbare Angabe füllt das Bild eine Seite A4 */
function blattgroesse(v: Verzeichnis): [number, number] {
  const [breite, hoehe] = [v.zahl(TAG.breite, 0), v.zahl(TAG.hoehe, 0)];
  const jeZoll = { 2: 72, 3: 72 / 2.54 }[v.zahl(TAG.einheit, 2)];
  const [b, h] = [(breite / v.zahl(TAG.aufloesungX, 0)) * (jeZoll ?? 0), (hoehe / v.zahl(TAG.aufloesungY, 0)) * (jeZoll ?? 0)];
  if (Math.min(b, h) >= 36 && Math.max(b, h) <= 5000) return [b, h];
  const [a4b, a4h] = breite > hoehe ? [A4[1], A4[0]] : A4;
  const faktor = Math.min(a4b / breite, a4h / hoehe);
  return [breite * faktor, hoehe * faktor];
}

/** Gespiegelte Lagen kommen aus keinem Scanner; ihre Drehung gilt trotzdem */
const DREHUNG: Record<number, number> = { 3: 180, 4: 180, 5: 90, 6: 90, 7: 270, 8: 270 };

function zeichne(pdf: PDFDocument, seite: PDFPage, v: Verzeichnis, bilder: readonly Bild[]): void {
  const { width, height } = seite.getSize();
  const [sx, sy] = [width / v.zahl(TAG.breite, 1), height / v.zahl(TAG.hoehe, 1)];
  for (const { daten, angaben, x, y, breite, hoehe } of bilder) {
    const strom = pdf.context.stream(daten, { Type: "XObject", Subtype: "Image", Width: breite, Height: hoehe, ...angaben });
    const name = seite.node.newXObject("Bild", pdf.context.register(strom));
    // Ein halber Pixel mehr nach unten: Zwischen zwei Streifen bliebe in manchen Ansichten sonst eine feine Linie
    const ueber = y + hoehe < v.zahl(TAG.hoehe, 0) ? 0.5 : 0;
    seite.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(breite * sx, 0, 0, (hoehe + ueber) * sy, x * sx, height - (y + hoehe + ueber) * sy),
      drawObject(name),
      popGraphicsState(),
    );
  }
}

/** Seiten der Datei; wirft TiffFehler, wenn sie sich nicht lesen lässt */
export const tiffSeitenzahl = (bytes: Uint8Array): number => tiffSeiten(bytes).seiten.length;

/** Dieselben Bytes ergeben dasselbe PDF: ohne Datum und Kennung */
export async function tiffAlsPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const { seiten, le } = tiffSeiten(bytes);
  const pdf = await PDFDocument.create({ updateMetadata: false });
  // let: Summe über alle Seiten, gegen kleine Dateien mit riesigem Inhalt
  let roh = 0;
  for (const v of seiten) {
    const [breite, hoehe] = [v.zahl(TAG.breite, 0), v.zahl(TAG.hoehe, 0)];
    if (breite * hoehe > PIXEL_HOECHSTENS) throw new TiffFehler(ZU_GROSS);
    const teile = stuecke(bytes, v);
    const kompression = v.zahl(TAG.kompression, 1);
    const fax = kompression >= 2 && kompression <= 4;
    // Fax und JPEG bleiben gepackt; auch dort können viele Streifen auf dieselben Bytes zeigen
    roh +=
      fax || kompression === 7
        ? teile.reduce((summe, { daten }) => summe + daten.length, 0)
        : (breite * hoehe * v.zahl(TAG.kanaele, 1) * v.zahl(TAG.bits, 1)) / 8;
    if (roh > ROH_HOECHSTENS) throw new TiffFehler(ZU_GROSS);
    const bilder = fax
      ? teile.map((teil) => faxBild(v, kompression, teil))
      : kompression === 7
        ? teile.map((teil) => jpegBild(v, teil))
        : [rohBild(v, kompression, teile, le)];
    const seite = pdf.addPage(blattgroesse(v));
    zeichne(pdf, seite, v, bilder);
    seite.setRotation(degrees(DREHUNG[v.zahl(TAG.lage, 1)] ?? 0));
  }
  return pdf.save();
}
