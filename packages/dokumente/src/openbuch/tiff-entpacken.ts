import { inflateSync } from "node:zlib";
import { TiffFehler } from "./tiff-lesen.ts";

/* Die Kompressionen, die OpenBuch selbst auflöst; Fax und JPEG kann ein PDF unverändert aufnehmen (tiff.ts) */

const KAPUTT = "Die TIFF-Datei ist beschädigt.";

/** PackBits (TIFF 6.0, Abschnitt 9): Zähler, dann so viele Bytes oder eines, das sich wiederholt */
function packbits(daten: Uint8Array, laenge: number): Uint8Array {
  const aus = new Uint8Array(laenge);
  // let: Lese- und Schreibstelle
  let [von, nach] = [0, 0];
  while (von < daten.length && nach < laenge) {
    const zaehler = daten[von++]!;
    if (zaehler === 128) continue;
    if (zaehler < 128) {
      const stueck = daten.subarray(von, von + zaehler + 1).subarray(0, laenge - nach);
      aus.set(stueck, nach);
      von += zaehler + 1;
      nach += stueck.length;
    } else {
      const n = 257 - zaehler;
      aus.fill(daten[von++] ?? 0, nach, Math.min(nach + n, laenge));
      nach += n;
    }
  }
  return aus;
}

const LEEREN = 256;
const ENDE = 257;

/** LZW (TIFF 6.0, Abschnitt 13): Codes mit 9 bis 12 Bit, das höchste zuerst, und einen Code früher breiter als bei GIF */
function lzw(daten: Uint8Array, laenge: number): Uint8Array {
  if (daten[0] === 0 && ((daten[1] ?? 0) & 1) === 1)
    throw new TiffFehler("Dieses TIFF nutzt eine veraltete Kompression. Speichere es als PDF und lade es noch einmal hoch.");
  const aus = new Uint8Array(laenge);
  // Jeder Eintrag der Tabelle steht schon in der Ausgabe: Stelle und Länge
  const [stelle, lang] = [new Uint32Array(4096), new Uint16Array(4096)];
  // let: Bitpuffer, Schreibstelle und Stand der Tabelle
  let [puffer, bits, nach, naechster, breite, vorherAb, vorherLang] = [0, 0, 0, 258, 9, 0, 0];
  for (const byte of daten) {
    puffer = ((puffer << 8) | byte) & 0xffffff;
    bits += 8;
    if (bits < breite) continue;
    bits -= breite;
    const code = (puffer >> bits) & ((1 << breite) - 1);
    if (code === ENDE || nach >= laenge) break;
    if (code === LEEREN) {
      [naechster, breite, vorherLang] = [258, 9, 0];
      continue;
    }
    const ab = nach;
    if (code < 256) aus[nach++] = code;
    else {
      // Der Eintrag, der gerade entsteht, ist der vorige Text und dessen erstes Zeichen
      const [quelle, n] = code < naechster ? [stelle[code]!, lang[code]!] : [vorherAb, vorherLang + 1];
      if (code > naechster || vorherLang === 0) throw new TiffFehler(KAPUTT);
      // let: je Byte des Eintrags; er darf sich mit dem Ziel überschneiden
      for (let i = 0; i < n && nach < laenge; i++) aus[nach++] = aus[quelle + i]!;
    }
    if (vorherLang > 0 && naechster < 4096) {
      stelle[naechster] = vorherAb;
      lang[naechster] = vorherLang + 1;
      naechster++;
    }
    [vorherAb, vorherLang] = [ab, nach - ab];
    if (naechster >= (1 << breite) - 1 && breite < 12) breite++;
  }
  return aus;
}

function deflate(daten: Uint8Array, laenge: number): Uint8Array {
  try {
    const roh = inflateSync(daten, { maxOutputLength: laenge + 1024 });
    const aus = new Uint8Array(laenge);
    aus.set(roh.subarray(0, laenge));
    return aus;
  } catch {
    throw new TiffFehler(KAPUTT);
  }
}

function ohne(daten: Uint8Array, laenge: number): Uint8Array {
  const aus = new Uint8Array(laenge);
  aus.set(daten.subarray(0, laenge));
  return aus;
}

const ENTPACKER: Record<number, (daten: Uint8Array, laenge: number) => Uint8Array> = { 1: ohne, 5: lzw, 8: deflate, 32946: deflate, 32773: packbits };

/** Liest rohe Bildzeilen, genau `laenge` Bytes; was fehlt, bleibt null */
export function entpacker(kompression: number): (daten: Uint8Array, laenge: number) => Uint8Array {
  const passend = ENTPACKER[kompression];
  if (!passend) throw new TiffFehler(`Dieses TIFF nutzt eine Kompression, die OpenBuch nicht liest (${kompression}). Speichere es als PDF.`);
  return passend;
}

/** Nimmt den horizontalen Prädiktor zurück: Jeder Wert steht als Unterschied zu seinem linken Nachbarn */
export function ohnePraediktor(roh: Uint8Array, zeile: number, kanaele: number, bits: 8 | 16, le: boolean): void {
  const schritt = (kanaele * bits) / 8;
  // let: je Bildzeile
  for (let ab = 0; ab + zeile <= roh.length; ab += zeile) {
    if (bits === 8) {
      // let: jeder Wert braucht den schon berechneten linken
      for (let i = ab + schritt; i < ab + zeile; i++) roh[i] = roh[i]! + roh[i - schritt]!;
      continue;
    }
    const sicht = new DataView(roh.buffer, roh.byteOffset, roh.byteLength);
    // let: jeder Wert braucht den schon berechneten linken
    for (let i = ab + schritt; i + 1 < ab + zeile; i += 2) sicht.setUint16(i, sicht.getUint16(i, le) + sicht.getUint16(i - schritt, le), le);
  }
}

/** Dreht die Bits jedes Bytes um, für Faxe mit dem niedrigsten Bit zuerst */
export function bitsGedreht(daten: Uint8Array): Uint8Array {
  return daten.map((b) => ((((b * 0x0802) & 0x22110) | ((b * 0x8020) & 0x88440)) * 0x10101) >>> 16);
}
