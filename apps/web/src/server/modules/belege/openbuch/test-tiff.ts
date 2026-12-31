/* TIFF-Dateien für Tests, von Hand gebaut: 32 × 32 Pixel, soweit nichts anderes dasteht */

export const B = 32;

export type Feld = [tag: number, typ: 3 | 4 | 5 | 7, werte: number[]];

/** Baut eine TIFF-Datei; `daten` je Seite als Stücke, deren Stellen und Längen der Bau selbst einträgt */
export function tiff(seiten: { felder: Feld[]; stuecke: Uint8Array[]; kacheln?: boolean }[], le = true): Uint8Array {
  const aus: number[] = le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42];
  const zahl = (n: number, bytes: number) => {
    const b = Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255);
    return le ? b : b.reverse();
  };
  const setze = (stelle: number, bytes: number[]) => aus.splice(stelle, bytes.length, ...bytes);
  // let: wo der Verweis auf das nächste Verzeichnis steht
  let verweis = 4;
  aus.push(0, 0, 0, 0);
  for (const { felder, stuecke, kacheln } of seiten) {
    const stellen = stuecke.map((s) => aus.push(...s) - s.length);
    const alle: Feld[] = [...felder, [kacheln ? 324 : 273, 4, stellen], [kacheln ? 325 : 279, 4, stuecke.map((s) => s.length)]];
    const eintraege = alle
      .sort((a, b) => a[0] - b[0])
      .map(([tag, typ, werte]) => {
        const roh = werte.flatMap((w) => (typ === 3 ? zahl(w, 2) : typ === 4 ? zahl(w, 4) : typ === 7 ? [w] : [...zahl(w, 4), ...zahl(1, 4)]));
        const wert = roh.length <= 4 ? Array.from({ length: 4 }, (_, i) => roh[i] ?? 0) : zahl(aus.push(...roh) - roh.length, 4);
        return [...zahl(tag, 2), ...zahl(typ, 2), ...zahl(werte.length, 4), ...wert];
      });
    setze(verweis, zahl(aus.length, 4));
    aus.push(...zahl(eintraege.length, 2), ...eintraege.flat());
    verweis = aus.length;
    aus.push(0, 0, 0, 0);
  }
  return Uint8Array.from(aus);
}

export const grund = (kompression: number, farbe: number, bits: number[], hoehe = B): Feld[] => [
  [256, 4, [B]],
  [257, 4, [hoehe]],
  [258, 3, bits],
  [259, 3, [kompression]],
  [262, 3, [farbe]],
  [277, 3, [bits.length]],
];
export const pixel = (je: (x: number, y: number) => number[]) => Uint8Array.from(Array.from({ length: B * B }, (_, i) => je(i % B, Math.floor(i / B))).flat());
