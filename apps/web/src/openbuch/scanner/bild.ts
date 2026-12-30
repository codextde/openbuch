import { abbildung, type Drehung, type Ecken, type Groesse } from "./geometrie.ts";

/** Wie `ImageData`, ohne DOM, damit Tests und der Service Worker damit rechnen können */
export interface Bild extends Groesse {
  /** RGBA, ein Byte je Kanal */
  daten: Uint8ClampedArray<ArrayBuffer>;
}

export type Filter = "farbe" | "schwarzweiss" | "original";

export const neuesBild = ({ breite, hoehe }: Groesse): Bild => ({ breite, hoehe, daten: new Uint8ClampedArray(breite * hoehe * 4) });

/** Helligkeit je Bildpunkt (ITU-R BT.601, ganzzahlig genähert) */
export function graustufen({ daten, breite, hoehe }: Bild): Uint8Array<ArrayBuffer> {
  const grau = new Uint8Array(breite * hoehe);
  for (let i = 0, q = 0; i < grau.length; i++, q += 4) grau[i] = (daten[q]! * 77 + daten[q + 1]! * 150 + daten[q + 2]! * 29) >> 8;
  return grau;
}

/** Zieht das Blatt zwischen den Ecken gerade; zwischen den Bildpunkten des Fotos wird gemittelt (bilinear) */
export function begradigen(foto: Bild, ecken: Ecken, ziel: Groesse): Bild {
  const [a, b, c, d, e, f, g, h] = abbildung(ecken, foto, ziel) as [number, number, number, number, number, number, number, number, number];
  const ergebnis = neuesBild(ziel);
  const { daten, breite, hoehe } = foto;
  const rechts = breite - 1;
  const unten = hoehe - 1;
  let o = 0;
  for (let y = 0; y < ziel.hoehe; y++) {
    const v = y + 0.5;
    for (let x = 0; x < ziel.breite; x++, o += 4) {
      const u = x + 0.5;
      const w = g * u + h * v + 1;
      const fx = Math.min(rechts, Math.max(0, (a * u + b * v + c) / w - 0.5));
      const fy = Math.min(unten, Math.max(0, (d * u + e * v + f) / w - 0.5));
      const x0 = fx | 0;
      const y0 = fy | 0;
      const ax = fx - x0;
      const ay = fy - y0;
      const q = (y0 * breite + x0) * 4;
      const neben = x0 < rechts ? 4 : 0;
      const drunter = y0 < unten ? breite * 4 : 0;
      for (let k = 0; k < 3; k++) {
        const oben = daten[q + k]! * (1 - ax) + daten[q + neben + k]! * ax;
        const tief = daten[q + drunter + k]! * (1 - ax) + daten[q + drunter + neben + k]! * ax;
        ergebnis.daten[o + k] = oben * (1 - ay) + tief * ay;
      }
      ergebnis.daten[o + 3] = 255;
    }
  }
  return ergebnis;
}

export function gedreht(bild: Bild, drehung: Drehung): Bild {
  if (drehung === 0) return bild;
  const { breite: b, hoehe: h } = bild;
  const quer = drehung !== 180;
  const ergebnis = neuesBild(quer ? { breite: h, hoehe: b } : bild);
  const von = new Uint32Array(bild.daten.buffer);
  const nach = new Uint32Array(ergebnis.daten.buffer);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < b; x++) {
      const ziel = drehung === 90 ? x * h + (h - 1 - y) : drehung === 180 ? (h - 1 - y) * b + (b - 1 - x) : (b - 1 - x) * h + y;
      nach[ziel] = von[y * b + x]!;
    }
  }
  return ergebnis;
}

/** Mittelwert der Umgebung je Bildpunkt, über die Summentafel in einer Zeit, die nicht vom Radius abhängt */
function umgebung(werte: Uint8Array, breite: number, hoehe: number, radius: number): Uint8Array<ArrayBuffer> {
  const tafel = new Float64Array((breite + 1) * (hoehe + 1));
  for (let y = 0; y < hoehe; y++) {
    let zeile = 0;
    for (let x = 0; x < breite; x++) {
      zeile += werte[y * breite + x]!;
      tafel[(y + 1) * (breite + 1) + x + 1] = tafel[y * (breite + 1) + x + 1]! + zeile;
    }
  }
  const mittel = new Uint8Array(breite * hoehe);
  for (let y = 0; y < hoehe; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(hoehe, y + radius + 1);
    for (let x = 0; x < breite; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(breite, x + radius + 1);
      const summe = tafel[y1 * (breite + 1) + x1]! - tafel[y0 * (breite + 1) + x1]! - tafel[y1 * (breite + 1) + x0]! + tafel[y0 * (breite + 1) + x0]!;
      mittel[y * breite + x] = summe / ((y1 - y0) * (x1 - x0));
    }
  }
  return mittel;
}

/** Größter (1) oder kleinster (-1) Wert der Umgebung, erst waagerecht, dann senkrecht */
function rand(werte: Uint8Array, breite: number, hoehe: number, radius: number, richtung: 1 | -1): Uint8Array<ArrayBuffer> {
  const lauf = (von: Uint8Array, laenge: number, reihen: number, schritt: number, zeilenschritt: number) => {
    const nach = new Uint8Array(von.length);
    for (let r = 0; r < reihen; r++) {
      for (let i = 0; i < laenge; i++) {
        const mitte = r * zeilenschritt + i * schritt;
        let wert = von[mitte]!;
        for (let j = Math.max(0, i - radius); j <= Math.min(laenge - 1, i + radius); j++) {
          const w = von[r * zeilenschritt + j * schritt]!;
          if (richtung === 1 ? w > wert : w < wert) wert = w;
        }
        nach[mitte] = wert;
      }
    }
    return nach;
  };
  return lauf(lauf(werte, breite, hoehe, 1, breite), hoehe, breite, breite, 1);
}

/** Füllt dunkle Stellen, die schmaler sind als der doppelte Radius: Schrift verschwindet, der Rand des Blatts bleibt */
export const schriftFuellen = (grau: Uint8Array, breite: number, hoehe: number, radius: number) =>
  rand(rand(grau, breite, hoehe, radius, 1), breite, hoehe, radius, -1);

/** Das Papier ohne Schrift, verkleinert gerechnet: Schatten und Lampenlicht ändern sich langsam */
function papierhelligkeit(grau: Uint8Array, breite: number, hoehe: number) {
  const teiler = Math.max(1, Math.round(Math.max(breite, hoehe) / 200));
  const b = Math.ceil(breite / teiler);
  const h = Math.ceil(hoehe / teiler);
  const klein = new Uint8Array(b * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < b; x++) {
      let hellster = 0;
      for (let dy = 0; dy < teiler; dy += 2)
        for (let dx = 0; dx < teiler; dx += 2) {
          const wert = grau[Math.min(hoehe - 1, y * teiler + dy) * breite + Math.min(breite - 1, x * teiler + dx)]!;
          if (wert > hellster) hellster = wert;
        }
      klein[y * b + x] = hellster;
    }
  }
  const glatt = umgebung(schriftFuellen(klein, b, h, 5), b, h, 4);
  return (x: number, y: number) => {
    const fx = Math.min(b - 1, Math.max(0, (x + 0.5) / teiler - 0.5));
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / teiler - 0.5));
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = Math.min(b - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const oben = glatt[y0 * b + x0]! * (1 - fx + x0) + glatt[y0 * b + x1]! * (fx - x0);
    const tief = glatt[y1 * b + x0]! * (1 - fx + x0) + glatt[y1 * b + x1]! * (fx - x0);
    return oben * (1 - fy + y0) + tief * (fy - y0);
  };
}

/**
 * Papier wird weiß, Schatten verschwinden, Farben bleiben erkennbar: Ein roter Stempel oder Minusbetrag kann etwas bedeuten
 * (BMF-Schreiben vom 28.11.2019, Rz. 137). Deshalb ist das die Vorgabe und Schwarz-Weiß eine Wahl.
 */
function aufhellen(bild: Bild): Bild {
  const papier = papierhelligkeit(graustufen(bild), bild.breite, bild.hoehe);
  const ergebnis = neuesBild(bild);
  for (let y = 0, o = 0; y < bild.hoehe; y++) {
    for (let x = 0; x < bild.breite; x++, o += 4) {
      // Dunkles Papier oder ein dunkles Foto nicht bis zum Rauschen aufziehen
      const faktor = 250 / Math.max(90, papier(x, y));
      for (let k = 0; k < 3; k++) {
        const wert = Math.min(255, bild.daten[o + k]! * faktor);
        // Schrift etwas dunkler, fast Weißes ganz weiß; beide Geraden treffen sich bei 128
        ergebnis.daten[o + k] = wert < 128 ? wert * 0.85 : 109 + (wert - 128) * 1.364;
      }
      ergebnis.daten[o + 3] = 255;
    }
  }
  return ergebnis;
}

/** Schwarz, wo ein Punkt deutlich dunkler ist als seine Umgebung (nach Bradley und Roth, „Adaptive Thresholding Using the Integral Image“) */
export function schwarzePunkte(bild: Bild): Uint8Array<ArrayBuffer> {
  const { breite, hoehe } = bild;
  const grau = graustufen(bild);
  const mittel = umgebung(grau, breite, hoehe, Math.max(8, Math.round(Math.max(breite, hoehe) / 60)));
  const schwarz = new Uint8Array(breite * hoehe);
  // Große dunkle Flächen, etwa ein Logo, sind im Vergleich zur Umgebung nicht dunkel; sie zählen deshalb auch für sich
  for (let i = 0; i < schwarz.length; i++) schwarz[i] = grau[i]! < mittel[i]! * 0.86 || grau[i]! < 48 ? 1 : 0;
  return schwarz;
}

export function filtern(bild: Bild, filter: Filter): Bild {
  if (filter === "original") return bild;
  if (filter === "farbe") return aufhellen(bild);
  const ergebnis = neuesBild(bild);
  const pixel = new Uint32Array(ergebnis.daten.buffer);
  const schwarz = schwarzePunkte(bild);
  // Weiß und Schwarz als ganze Bildpunkte; Browser rechnen auf allen heutigen Geräten little-endian
  for (let i = 0; i < pixel.length; i++) pixel[i] = schwarz[i] ? 0xff000000 : 0xffffffff;
  return ergebnis;
}
