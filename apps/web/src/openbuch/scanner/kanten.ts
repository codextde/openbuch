import { schriftFuellen } from "./bild.ts";
import { type Ecken, flaeche, istKonvex, ordneEcken, type Punkt } from "./geometrie.ts";

/*
 * Findet das Blatt im Foto, ohne fremde Bibliothek und ohne Netz: Schrift zuschütten, Kanten messen, Geraden suchen
 * (Hough-Transformation, Stimmen nur in Richtung der Kante), aus je zwei Paaren gegenüberliegender Geraden Vierecke bilden
 * und das nehmen, dessen Seiten am dichtesten auf Kanten liegen. Ohne klares Viereck kommt null; dann wählt der Mensch.
 */

/** Längere Seite des Bilds, in dem gesucht wird; mehr macht das Ergebnis nicht genauer, nur langsamer */
export const SUCHGROESSE = 320;

const WINKEL = 180;
const COS = Float64Array.from({ length: WINKEL }, (_, t) => Math.cos((t * Math.PI) / WINKEL));
const SIN = Float64Array.from({ length: WINKEL }, (_, t) => Math.sin((t * Math.PI) / WINKEL));

interface Kanten {
  breite: number;
  hoehe: number;
  /** Stärke der Kante je Bildpunkt */
  staerke: Float32Array;
  /** Richtung quer zur Kante, 0 bis 179 Grad */
  winkel: Uint8Array;
  schwelle: number;
}

interface Gerade {
  /** x · cos + y · sin = abstand */
  winkel: number;
  abstand: number;
}

function weich(werte: Uint8Array, breite: number, hoehe: number): Float32Array {
  const zeilen = new Float32Array(werte.length);
  const ergebnis = new Float32Array(werte.length);
  for (let y = 0; y < hoehe; y++)
    for (let x = 0; x < breite; x++) {
      const i = y * breite + x;
      zeilen[i] = (werte[x > 0 ? i - 1 : i]! + 2 * werte[i]! + werte[x < breite - 1 ? i + 1 : i]!) / 4;
    }
  for (let y = 0; y < hoehe; y++)
    for (let x = 0; x < breite; x++) {
      const i = y * breite + x;
      ergebnis[i] = (zeilen[y > 0 ? i - breite : i]! + 2 * zeilen[i]! + zeilen[y < hoehe - 1 ? i + breite : i]!) / 4;
    }
  return ergebnis;
}

function messeKanten(grau: Uint8Array, breite: number, hoehe: number): Kanten {
  const radius = Math.max(2, Math.round(Math.max(breite, hoehe) / 80));
  const glatt = weich(schriftFuellen(grau, breite, hoehe, radius), breite, hoehe);
  const staerke = new Float32Array(breite * hoehe);
  const winkel = new Uint8Array(breite * hoehe);
  const verteilung = new Uint32Array(1024);
  for (let y = 1; y < hoehe - 1; y++) {
    for (let x = 1; x < breite - 1; x++) {
      const i = y * breite + x;
      const lo = glatt[i - breite - 1]!;
      const ro = glatt[i - breite + 1]!;
      const lu = glatt[i + breite - 1]!;
      const ru = glatt[i + breite + 1]!;
      const gx = ro + 2 * glatt[i + 1]! + ru - lo - 2 * glatt[i - 1]! - lu;
      const gy = lu + 2 * glatt[i + breite]! + ru - lo - 2 * glatt[i - breite]! - ro;
      const s = Math.hypot(gx, gy);
      staerke[i] = s;
      winkel[i] = Math.round((Math.atan2(gy, gx) * WINKEL) / Math.PI + WINKEL) % WINKEL;
      verteilung[Math.min(1023, s | 0)]!++;
    }
  }
  // Die stärksten zehn Prozent, aber nie bloßes Rauschen einer glatten Fläche
  let rest = breite * hoehe * 0.1;
  let schwelle = 1023;
  while (schwelle > 0 && rest > 0) rest -= verteilung[schwelle--]!;
  return { breite, hoehe, staerke, winkel, schwelle: Math.max(18, schwelle) };
}

/** Die deutlichsten Geraden; dicht nebeneinander liegende zählen als eine */
function suchgeraden(kanten: Kanten, hoechstens: number): Gerade[] {
  const { breite, hoehe, staerke, winkel, schwelle } = kanten;
  const diagonale = Math.ceil(Math.hypot(breite, hoehe));
  const spalten = diagonale * 2 + 1;
  const stimmen = new Float32Array(WINKEL * spalten);
  for (let y = 1; y < hoehe - 1; y++) {
    for (let x = 1; x < breite - 1; x++) {
      const i = y * breite + x;
      const s = staerke[i]!;
      if (s < schwelle) continue;
      // Nur der Kamm der Kante stimmt ab, sonst wird aus einem breiten Übergang ein Bündel Geraden
      const quer = winkel[i]!;
      const dx = Math.round(COS[quer]!);
      const dy = Math.round(SIN[quer]!);
      if (s < staerke[i + dy * breite + dx]! || s < staerke[i - dy * breite - dx]!) continue;
      const gewicht = Math.min(s, schwelle * 3);
      for (let d = -4; d <= 4; d++) {
        const t = (quer + d + WINKEL) % WINKEL;
        const abstand = Math.round(x * COS[t]! + y * SIN[t]!) + diagonale;
        stimmen[t * spalten + abstand]! += gewicht;
      }
    }
  }
  const geraden: Gerade[] = [];
  const mindestens = schwelle * Math.min(breite, hoehe) * 0.12;
  for (let n = 0; n < hoechstens; n++) {
    let beste = 0;
    for (let i = 1; i < stimmen.length; i++) if (stimmen[i]! > stimmen[beste]!) beste = i;
    if (stimmen[beste]! < mindestens) break;
    const t = Math.floor(beste / spalten);
    const r = (beste % spalten) - diagonale;
    geraden.push({ winkel: t, abstand: r });
    for (let dt = -8; dt <= 8; dt++) {
      // Über 180 Grad hinaus ist es dieselbe Gerade mit umgekehrtem Vorzeichen
      const roh = t + dt;
      const tt = (roh + WINKEL) % WINKEL;
      const rr = roh < 0 || roh >= WINKEL ? -r : r;
      for (let dr = -7; dr <= 7; dr++) {
        const stelle = rr + dr + diagonale;
        if (stelle >= 0 && stelle < spalten) stimmen[tt * spalten + stelle] = 0;
      }
    }
  }
  return geraden;
}

function schnitt(a: Gerade, b: Gerade): Punkt | null {
  const teiler = COS[a.winkel]! * SIN[b.winkel]! - SIN[a.winkel]! * COS[b.winkel]!;
  if (Math.abs(teiler) < 0.35) return null;
  return {
    x: (a.abstand * SIN[b.winkel]! - b.abstand * SIN[a.winkel]!) / teiler,
    y: (b.abstand * COS[a.winkel]! - a.abstand * COS[b.winkel]!) / teiler,
  };
}

const zwischenwinkel = (a: number, b: number) => Math.min(Math.abs(a - b), WINKEL - Math.abs(a - b));

/** Anteil der Strecke, der auf einer Kante in ihrer Richtung liegt, einen Bildpunkt daneben eingeschlossen */
function deckung({ breite, hoehe, staerke, winkel, schwelle }: Kanten, a: Punkt, b: Punkt): number {
  const quer = ((Math.round((Math.atan2(b.y - a.y, b.x - a.x) * WINKEL) / Math.PI) + 90) % WINKEL) + WINKEL;
  const nx = Math.cos((quer * Math.PI) / WINKEL);
  const ny = Math.sin((quer * Math.PI) / WINKEL);
  const proben = Math.max(12, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 4));
  let treffer = 0;
  for (let i = 0; i < proben; i++) {
    const anteil = (i + 0.5) / proben;
    for (const seitlich of [0, 1, -1, 2, -2]) {
      const x = Math.round(a.x + (b.x - a.x) * anteil + nx * seitlich);
      const y = Math.round(a.y + (b.y - a.y) * anteil + ny * seitlich);
      if (x < 0 || y < 0 || x >= breite || y >= hoehe) continue;
      const stelle = y * breite + x;
      if (staerke[stelle]! >= schwelle * 0.6 && zwischenwinkel(winkel[stelle]!, quer % WINKEL) <= 20) {
        treffer++;
        break;
      }
    }
  }
  return treffer / proben;
}

/** Schiebt jede Seite auf den Kamm ihrer Kante (Ausgleichsgerade) und schneidet neu: genauer als ein Bildpunkt der Suche */
function nachziehen({ breite, hoehe, staerke }: Kanten, ecken: Ecken): Ecken {
  const seiten = ecken.map((a, i) => {
    const b = ecken[(i + 1) % 4]!;
    const laenge = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = -(b.y - a.y) / laenge;
    const ny = (b.x - a.x) / laenge;
    let gewicht = 0;
    let summeT = 0;
    let summeV = 0;
    let summeTT = 0;
    let summeTV = 0;
    for (let n = 0; n < 48; n++) {
      const t = 0.06 + (0.88 * n) / 47;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      let zaehler = 0;
      let nenner = 0;
      for (let v = -3; v <= 3; v++) {
        const x = Math.round(px + nx * v);
        const y = Math.round(py + ny * v);
        if (x < 1 || y < 1 || x >= breite - 1 || y >= hoehe - 1) continue;
        const s = staerke[y * breite + x]! ** 2;
        // Der Punkt sitzt auf dem Raster, nicht genau auf der Senkrechten: seinen wahren Abstand nehmen
        zaehler += s * ((x - px) * nx + (y - py) * ny);
        nenner += s;
      }
      if (nenner === 0) continue;
      const v = zaehler / nenner;
      const w = Math.sqrt(nenner);
      gewicht += w;
      summeT += w * t;
      summeV += w * v;
      summeTT += w * t * t;
      summeTV += w * t * v;
    }
    const teiler = gewicht * summeTT - summeT ** 2;
    if (!(teiler > 1e-9)) return [a, b] as const;
    const steigung = (gewicht * summeTV - summeT * summeV) / teiler;
    const anfang = (summeV - steigung * summeT) / gewicht;
    const versetzt = (p: Punkt, v: number): Punkt => ({ x: p.x + nx * v, y: p.y + ny * v });
    return [versetzt(a, anfang), versetzt(b, anfang + steigung)] as const;
  });
  return seiten.map(([c, d], i) => {
    const [a, b] = seiten[(i + 3) % 4]!;
    const teiler = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    if (Math.abs(teiler) < 1e-6) return ecken[i]!;
    const ab = a.x * b.y - a.y * b.x;
    const cd = c.x * d.y - c.y * d.x;
    return { x: (ab * (c.x - d.x) - (a.x - b.x) * cd) / teiler, y: (ab * (c.y - d.y) - (a.y - b.y) * cd) / teiler };
  }) as Ecken;
}

/** Das Blatt in einem Graustufenbild mit höchstens SUCHGROESSE Bildpunkten auf der langen Seite, sonst null */
export function findeBlatt(grau: Uint8Array, breite: number, hoehe: number): Ecken | null {
  const kanten = messeKanten(grau, breite, hoehe);
  const geraden = suchgeraden(kanten, 14);
  const paare: [Gerade, Gerade][] = [];
  const mindestabstand = Math.min(breite, hoehe) * 0.15;
  for (let i = 0; i < geraden.length; i++)
    for (let j = i + 1; j < geraden.length; j++) {
      const a = geraden[i]!;
      const b = geraden[j]!;
      if (zwischenwinkel(a.winkel, b.winkel) > 28) continue;
      // Gegenüber heißt: in der Mitte des Bilds weit genug auseinander
      const lage = (g: Gerade) => (breite / 2) * COS[g.winkel]! + (hoehe / 2) * SIN[g.winkel]! - g.abstand;
      const gleicheRichtung = Math.abs(a.winkel - b.winkel) < 90;
      if (Math.abs(lage(a) - (gleicheRichtung ? lage(b) : -lage(b))) < mindestabstand) continue;
      paare.push([a, b]);
    }

  const spielraum = 0.04;
  let beste: { ecken: Ecken; wert: number } | null = null;
  for (let i = 0; i < paare.length; i++) {
    for (let j = i + 1; j < paare.length; j++) {
      const [a, b] = paare[i]!;
      const [c, d] = paare[j]!;
      if (zwischenwinkel(a.winkel, c.winkel) < 50) continue;
      const punkte = [schnitt(a, c), schnitt(c, b), schnitt(b, d), schnitt(d, a)];
      if (punkte.some((p) => !p || p.x < -breite * spielraum || p.y < -hoehe * spielraum || p.x > breite * (1 + spielraum) || p.y > hoehe * (1 + spielraum)))
        continue;
      const ecken = ordneEcken(punkte as Punkt[]);
      const anteil = flaeche(ecken) / (breite * hoehe);
      if (anteil < 0.1 || !istKonvex(ecken)) continue;
      const seiten = ecken.map((p, n) => deckung(kanten, p, ecken[(n + 1) % 4]!));
      const schlechteste = Math.min(...seiten);
      if (schlechteste < 0.5) continue;
      const mittel = seiten.reduce((s, w) => s + w, 0) / 4;
      if (mittel < 0.7) continue;
      const wert = (mittel + schlechteste) * anteil ** 0.25;
      if (!beste || wert > beste.wert) beste = { ecken, wert };
    }
  }
  if (!beste) return null;
  const genau = nachziehen(kanten, beste.ecken);
  // Einen halben Bildpunkt nach innen, sonst bleibt am Rand ein Streifen vom Tisch stehen
  const mitte = { x: genau.reduce((s, p) => s + p.x, 0) / 4, y: genau.reduce((s, p) => s + p.y, 0) / 4 };
  const ecken = genau.map((p) => ({
    x: Math.min(1, Math.max(0, (p.x + 0.5 + Math.sign(mitte.x - p.x) * 0.6) / breite)),
    y: Math.min(1, Math.max(0, (p.y + 0.5 + Math.sign(mitte.y - p.y) * 0.6) / hoehe)),
  })) as Ecken;
  return istKonvex(ecken) ? ecken : null;
}
