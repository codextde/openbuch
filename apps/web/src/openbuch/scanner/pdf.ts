import type { Groesse } from "./geometrie.ts";

/** Eine fertige Seite: ein JPEG (Farbe, Original) oder ein Bit je Bildpunkt, mit deflate gepackt (Schwarz-Weiß) */
export type Seitenbild = Groesse & ({ art: "jpeg"; bytes: Uint8Array<ArrayBuffer> } | { art: "bitmap"; bytes: Uint8Array<ArrayBuffer> });

/** Blattgröße in Punkt: A4, wenn das Bild dessen Verhältnis hat, sonst mit 200 Bildpunkten je Zoll */
function blatt({ breite, hoehe }: Groesse): [number, number] {
  const verhaeltnis = hoehe / breite;
  if (Math.abs(verhaeltnis - 297 / 210) < 0.01) return [595.28, 841.89];
  if (Math.abs(verhaeltnis - 210 / 297) < 0.01) return [841.89, 595.28];
  return [(breite * 72) / 200, (hoehe * 72) / 200];
}

/** Datum wie im PDF verlangt (ISO 32000-1, 7.9.4), in Weltzeit */
const pdfDatum = (zeit: Date) => `D:${zeit.toISOString().slice(0, 19).replaceAll(/[-T:]/g, "")}Z`;

/**
 * Schreibt die Seiten in ein PDF, je Seite ein Bild ohne erneutes Verlustrechnen. Eigene Zeilen statt pdf-lib: Die Seite ohne
 * Netz (offline.tsx) lädt jedes Byte auf Vorrat, und mehr als Bilder auf Blättern kommt hier nicht vor.
 */
export function schreibePdf(seiten: Seitenbild[], erstellt: Date): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder();
  const teile: Uint8Array<ArrayBuffer>[] = [];
  const stellen: number[] = [];
  // let: Die Tabelle am Ende nennt je Objekt, wie viele Bytes davor stehen
  let laenge = 0;
  const schreibe = (teil: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof teil === "string" ? text.encode(teil) : teil;
    teile.push(bytes);
    laenge += bytes.byteLength;
  };
  const objekt = (nummer: number, ...inhalt: (string | Uint8Array<ArrayBuffer>)[]) => {
    stellen[nummer] = laenge;
    schreibe(`${nummer} 0 obj\n`);
    for (const teil of inhalt) schreibe(teil);
    schreibe("\nendobj\n");
  };

  // Vier Bytes über 127 hinter dem Kopf sagen Programmen, dass die Datei binär ist (ISO 32000-1, 7.5.2)
  schreibe("%PDF-1.4\n%");
  schreibe(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const seite = (i: number) => 4 + i * 3;
  objekt(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objekt(2, `<< /Type /Pages /Count ${seiten.length} /Kids [${seiten.map((_, i) => `${seite(i)} 0 R`).join(" ")}] >>`);
  objekt(3, `<< /Producer (OpenBuch) /CreationDate (${pdfDatum(erstellt)}) >>`);
  seiten.forEach((bild, i) => {
    const [breite, hoehe] = blatt(bild).map((wert) => Number(wert.toFixed(2))) as [number, number];
    const nummer = seite(i);
    const zeichnen = `q ${breite} 0 0 ${hoehe} 0 0 cm /B Do Q`;
    objekt(
      nummer,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${breite} ${hoehe}] /Resources << /XObject << /B ${nummer + 2} 0 R >> >> /Contents ${nummer + 1} 0 R >>`,
    );
    objekt(nummer + 1, `<< /Length ${zeichnen.length} >>\nstream\n${zeichnen}\nendstream`);
    const art =
      bild.art === "jpeg"
        ? "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode"
        : "/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode";
    objekt(
      nummer + 2,
      `<< /Type /XObject /Subtype /Image /Width ${bild.breite} /Height ${bild.hoehe} ${art} /Length ${bild.bytes.byteLength} >>\nstream\n`,
      bild.bytes,
      "\nendstream",
    );
  });

  const tabelle = laenge;
  schreibe(`xref\n0 ${stellen.length}\n0000000000 65535 f \n`);
  for (const stelle of stellen.slice(1)) schreibe(`${String(stelle).padStart(10, "0")} 00000 n \n`);
  schreibe(`trailer\n<< /Size ${stellen.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${tabelle}\n%%EOF\n`);

  const datei = new Uint8Array(laenge);
  teile.reduce((stelle, teil) => {
    datei.set(teil, stelle);
    return stelle + teil.byteLength;
  }, 0);
  return datei;
}

/** Schwarze Punkte als ein Bit je Bildpunkt, 1 ist weiß, jede Zeile beginnt auf einem ganzen Byte */
export function alsBits(schwarz: Uint8Array, { breite, hoehe }: Groesse): Uint8Array<ArrayBuffer> {
  const zeile = Math.ceil(breite / 8);
  const bits = new Uint8Array(zeile * hoehe).fill(255);
  schwarz.forEach((punkt, i) => {
    const x = i % breite;
    if (punkt) bits[((i - x) / breite) * zeile + (x >> 3)]! &= ~(128 >> (x & 7));
  });
  return bits;
}

/** Packt mit dem deflate des Browsers im Rahmen von zlib, wie es FlateDecode erwartet (ISO 32000-1, 7.4.4) */
export async function packen(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const strom = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(strom).arrayBuffer());
}
