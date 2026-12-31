import { type Bild, neuesBild } from "./bild.ts";
import { abbildung, type Ecken, type Groesse } from "./geometrie.ts";

/** Gleichverteilte Zahlen aus einem festen Startwert, damit jeder Lauf dasselbe Foto sieht */
function zufall(start: number) {
  let z = start;
  return () => {
    z = (z * 1664525 + 1013904223) % 4294967296;
    return z / 4294967296;
  };
}

interface Szene {
  groesse?: Groesse;
  ecken: Ecken;
  papier?: number;
  tisch?: number;
  rauschen?: number;
  schatten?: number;
  schrift?: boolean;
  /** Dunkle Fugen zwischen den Brettern des Tischs, alle so viele Bildpunkte */
  fugen?: number;
  /** Ein Daumen über der Kante, Mitte und Radius in Bildpunkten */
  daumen?: { x: number; y: number; radius: number };
}

/** Ein nachgestelltes Foto: ein beschriebenes Blatt schräg auf einem gemaserten Tisch, mit Schatten und Rauschen */
export function testFoto({
  groesse = { breite: 240, hoehe: 320 },
  ecken,
  papier = 225,
  tisch = 95,
  rauschen = 8,
  schatten = 0.25,
  schrift = true,
  fugen,
  daumen,
}: Szene): Bild {
  const bild = neuesBild(groesse);
  const naechste = zufall(7);
  // Vom Foto zurück aufs Blatt: dieselbe Abbildung wie beim Begradigen, mit vertauschten Seiten
  const blatt = { breite: 210, hoehe: 297 };
  const hin = umkehren(abbildung(ecken, groesse, blatt));
  for (let y = 0, o = 0; y < groesse.hoehe; y++) {
    for (let x = 0; x < groesse.breite; x++, o += 4) {
      const w = hin[6]! * (x + 0.5) + hin[7]! * (y + 0.5) + hin[8]!;
      const u = (hin[0]! * (x + 0.5) + hin[1]! * (y + 0.5) + hin[2]!) / w;
      const v = (hin[3]! * (x + 0.5) + hin[4]! * (y + 0.5) + hin[5]!) / w;
      const aufBlatt = u >= 0 && v >= 0 && u < blatt.breite && v < blatt.hoehe;
      const licht = 1 - schatten * (x / groesse.breite);
      let wert = tisch + 14 * Math.sin(x / 9 + Math.sin(y / 40) * 3);
      if (aufBlatt) {
        wert = papier;
        const zeile = Math.floor(v / 9);
        if (schrift && u > 22 && u < 170 - (zeile % 4) * 22 && v > 40 && v < 250 && v % 9 < 3 && (u * 3 + zeile * 5) % 13 < 9) wert = 40;
      }
      if (!aufBlatt && fugen && (x + y * 0.1) % fugen < 2) wert = 30;
      if (daumen && Math.hypot(x - daumen.x, y - daumen.y) < daumen.radius) wert = 150;
      wert = wert * licht + (naechste() - 0.5) * 2 * rauschen;
      bild.daten[o] = wert;
      bild.daten[o + 1] = wert;
      bild.daten[o + 2] = wert * 0.96;
      bild.daten[o + 3] = 255;
    }
  }
  return bild;
}

function umkehren(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
}
