import type { Seite } from "./ablage.ts";
import { begradigen, type Bild, filtern, gedreht, graustufen, schwarzePunkte } from "./bild.ts";
import { type Ecken, type Groesse, zielgroesse } from "./geometrie.ts";
import { findeBlatt, SUCHGROESSE } from "./kanten.ts";
import { alsBits, packen, schreibePdf, type Seitenbild } from "./pdf.ts";

/** Lange Seite im PDF: A4 mit 200 Bildpunkten je Zoll, so scharf wie ein gewöhnlicher Scan */
const PDF_LAENGE = 2339;
const VORSCHAU_LAENGE = 1100;
/** Ein Foto aus der Mediathek wird höchstens so groß weitergeführt, sonst geht dem Telefon der Speicher aus */
const FOTO_LAENGE = 4000;
/** Ein Beleg soll auch mit schlechtem Netz hinausgehen */
const PDF_BYTES = 2_000_000;

type Quelle = HTMLVideoElement | ImageBitmap;

const groesseVon = (quelle: Quelle): Groesse =>
  quelle instanceof ImageBitmap ? { breite: quelle.width, hoehe: quelle.height } : { breite: quelle.videoWidth, hoehe: quelle.videoHeight };

function eingepasst({ breite, hoehe }: Groesse, laenge: number): Groesse {
  const faktor = Math.min(1, laenge / Math.max(breite, hoehe));
  return { breite: Math.max(1, Math.round(breite * faktor)), hoehe: Math.max(1, Math.round(hoehe * faktor)) };
}

function leinwand({ breite, hoehe }: Groesse): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = breite;
  canvas.height = hoehe;
  return canvas;
}

/** Safari gibt den Speicher einer Zeichenfläche erst frei, wenn sie leer ist; ohne das bricht es nach wenigen Seiten ab */
function leeren(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

function lies(quelle: Quelle, laenge: number, canvas?: HTMLCanvasElement): Bild {
  const { breite, hoehe } = eingepasst(groesseVon(quelle), laenge);
  const flaeche = canvas ?? leinwand({ breite, hoehe });
  if (flaeche.width !== breite || flaeche.height !== hoehe) {
    flaeche.width = breite;
    flaeche.height = hoehe;
  }
  const stift = flaeche.getContext("2d", { willReadFrequently: true })!;
  stift.drawImage(quelle, 0, 0, breite, hoehe);
  const daten = stift.getImageData(0, 0, breite, hoehe).data as Uint8ClampedArray<ArrayBuffer>;
  if (!canvas) leeren(flaeche);
  return { breite, hoehe, daten };
}

/** Sucht das Blatt im laufenden Bild oder im fertigen Foto; `canvas` wird beim laufenden Bild wiederverwendet */
export function sucheBlatt(quelle: Quelle, canvas?: HTMLCanvasElement): Ecken | null {
  const bild = lies(quelle, SUCHGROESSE, canvas);
  return findeBlatt(graustufen(bild), bild.breite, bild.hoehe);
}

const alsJpeg = (canvas: HTMLCanvasElement, guete: number) =>
  new Promise<Blob>((ok, fehler) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : fehler(new Error("Das Bild lässt sich nicht speichern."))), "image/jpeg", guete),
  );

/** Hält das laufende Bild als Foto fest, in voller Auflösung, und sucht darin das Blatt */
export async function fotografiere(quelle: Quelle): Promise<{ foto: Blob; ecken: Ecken | null }> {
  const groesse = eingepasst(groesseVon(quelle), FOTO_LAENGE);
  const canvas = leinwand(groesse);
  canvas.getContext("2d")!.drawImage(quelle, 0, 0, groesse.breite, groesse.hoehe);
  const [foto, ecken] = [await alsJpeg(canvas, 0.92), sucheBlatt(quelle)];
  leeren(canvas);
  return { foto, ecken };
}

/** Öffnet ein Foto aus der Mediathek, aufrecht laut seinen Angaben (EXIF) */
export async function oeffneFoto(datei: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(datei, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Dieses Bild kann dein Browser nicht öffnen. Nimm ein JPEG oder PNG.");
  }
}

async function begradigt(seite: Seite, laenge: number): Promise<Bild> {
  const foto = await oeffneFoto(seite.foto);
  try {
    // Für die Vorschau reicht ein kleineres Foto; für das PDF zählt jeder Bildpunkt
    const bild = lies(foto, laenge < PDF_LAENGE ? laenge * 1.4 : FOTO_LAENGE);
    return gedreht(begradigen(bild, seite.ecken, zielgroesse(seite.ecken, bild, laenge)), seite.drehung);
  } finally {
    foto.close();
  }
}

function zeichne(bild: Bild): HTMLCanvasElement {
  const canvas = leinwand(bild);
  canvas.getContext("2d")!.putImageData(new ImageData(bild.daten, bild.breite, bild.hoehe), 0, 0);
  return canvas;
}

/** So sieht die Seite im Beleg aus, kleiner gerechnet */
export async function vorschau(seite: Seite): Promise<Blob> {
  const canvas = zeichne(filtern(await begradigt(seite, VORSCHAU_LAENGE), seite.filter));
  const blob = await alsJpeg(canvas, 0.85);
  leeren(canvas);
  return blob;
}

async function seitenbild(seite: Seite, bytes: number): Promise<Seitenbild> {
  const bild = await begradigt(seite, PDF_LAENGE);
  const { breite, hoehe } = bild;
  if (seite.filter === "schwarzweiss") return { art: "bitmap", breite, hoehe, bytes: await packen(alsBits(schwarzePunkte(bild), bild)) };
  const canvas = zeichne(filtern(bild, seite.filter));
  const jpeg = await [0.7, 0.58, 0.46].reduce(async (bisher, guete) => ((await bisher).size <= bytes ? bisher : alsJpeg(canvas, guete)), alsJpeg(canvas, 0.82));
  leeren(canvas);
  return { art: "jpeg", breite, hoehe, bytes: new Uint8Array(await jpeg.arrayBuffer()) };
}

/** Alle Seiten eines Belegs als ein PDF, möglichst unter 2 MB; nacheinander, weil jede entpackt viel Speicher braucht */
export async function alsPdf(seiten: Seite[], erstellt: Date): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = Math.max(180_000, PDF_BYTES / seiten.length);
  const bilder: Seitenbild[] = [];
  for (const seite of seiten) bilder.push(await seitenbild(seite, bytes));
  return schreibePdf(bilder, erstellt);
}
