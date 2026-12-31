/** Ein Punkt im Bild, 0 bis 1 von links und von oben: gilt so für die Vorschau der Kamera wie für das große Foto */
export interface Punkt {
  x: number;
  y: number;
}

/** Die Ecken des Blatts: oben links, oben rechts, unten rechts, unten links */
export type Ecken = [Punkt, Punkt, Punkt, Punkt];

export interface Groesse {
  breite: number;
  hoehe: number;
}

export const GANZES_BILD: Ecken = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const abstand = (a: Punkt, b: Punkt) => Math.hypot(a.x - b.x, a.y - b.y);
const kreuz = (o: Punkt, a: Punkt, b: Punkt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Im Uhrzeigersinn um die Mitte, beginnend oben links */
export function ordneEcken(punkte: Punkt[]): Ecken {
  const mitte = { x: punkte.reduce((s, p) => s + p.x, 0) / 4, y: punkte.reduce((s, p) => s + p.y, 0) / 4 };
  const rund = [...punkte].sort((a, b) => Math.atan2(a.y - mitte.y, a.x - mitte.x) - Math.atan2(b.y - mitte.y, b.x - mitte.x));
  const start = rund.reduce((beste, p, i) => (p.x + p.y < rund[beste]!.x + rund[beste]!.y ? i : beste), 0);
  return [0, 1, 2, 3].map((i) => rund[(start + i) % 4]!) as Ecken;
}

/** Ob die Ecken ein Viereck ohne Einbuchtung und ohne gekreuzte Seiten sind; nur das lässt sich gerade ziehen */
export function istKonvex(ecken: Ecken): boolean {
  return ecken.every((ecke, i) => kreuz(ecke, ecken[(i + 1) % 4]!, ecken[(i + 2) % 4]!) > 1e-4);
}

/** Anteil der Fläche des Bilds */
export const flaeche = (ecken: Ecken) => Math.abs(ecken.reduce((summe, p, i) => summe + p.x * ecken[(i + 1) % 4]!.y - ecken[(i + 1) % 4]!.x * p.y, 0)) / 2;

/** Größte Verschiebung einer Ecke; damit merkt der Auslöser, ob die Hand still hält */
export const groessteBewegung = (a: Ecken, b: Ecken) => Math.max(...a.map((p, i) => abstand(p, b[i]!)));

const mal = (ecken: Ecken, { breite, hoehe }: Groesse) => ecken.map((p) => ({ x: p.x * breite, y: p.y * hoehe })) as Ecken;

const A4 = 297 / 210;

function aufA4({ breite, hoehe }: Groesse): Groesse {
  const verhaeltnis = hoehe / breite;
  if (Math.abs(verhaeltnis / A4 - 1) < 0.08) return { breite, hoehe: breite * A4 };
  return Math.abs(verhaeltnis * A4 - 1) < 0.08 ? { breite: hoehe * A4, hoehe } : { breite, hoehe };
}

/**
 * Größe des begradigten Blatts: so viele Pixel, wie die längeren Seiten im Foto haben, höchstens `hoechstens` auf der langen
 * Seite. Was fast das Verhältnis von A4 hat, wird genau A4; schräg fotografiert weicht es sonst um ein paar Prozent ab.
 */
export function zielgroesse(ecken: Ecken, foto: Groesse, hoechstens: number): Groesse {
  const [a, b, c, d] = mal(ecken, foto);
  const gemessen = { breite: Math.max(abstand(a, b), abstand(d, c), 1), hoehe: Math.max(abstand(a, d), abstand(b, c), 1) };
  const { breite, hoehe } = aufA4(gemessen);
  const faktor = Math.min(1, hoechstens / Math.max(breite, hoehe));
  return { breite: Math.max(1, Math.round(breite * faktor)), hoehe: Math.max(1, Math.round(hoehe * faktor)) };
}

/**
 * Abbildung vom begradigten Blatt zurück ins Foto (projektiv, acht Unbekannte): Zeilen einer 3×3-Matrix mit 1 unten rechts.
 * Gerechnet wird rückwärts, damit jeder Punkt des Ergebnisses genau einen Wert bekommt.
 */
export function abbildung(ecken: Ecken, foto: Groesse, ziel: Groesse): number[] {
  const quelle = mal(ecken, foto);
  const ecke = mal(GANZES_BILD, ziel);
  const zeilen = ecke.flatMap(({ x: u, y: v }, i) => {
    const { x, y } = quelle[i]!;
    return [
      [u, v, 1, 0, 0, 0, -u * x, -v * x, x],
      [0, 0, 0, u, v, 1, -u * y, -v * y, y],
    ];
  });
  return [...loese(zeilen), 1];
}

/** Lineares Gleichungssystem, Gauß mit Spaltenpivot; jede Zeile trägt rechts ihren Wert */
function loese(anfang: number[][]): number[] {
  const n = anfang.length;
  const fertig = anfang.reduce((zeilen, _, spalte) => {
    const pivot = zeilen.reduce((beste, zeile, z) => (z > spalte && Math.abs(zeile[spalte]!) > Math.abs(zeilen[beste]![spalte]!) ? z : beste), spalte);
    const kopf = zeilen[pivot]!;
    if (Math.abs(kopf[spalte]!) < 1e-12) throw new Error("Die Ecken ergeben kein Blatt.");
    const getauscht = zeilen.with(pivot, zeilen[spalte]!).with(spalte, kopf);
    return getauscht.map((zeile, z) => (z === spalte ? zeile : zeile.map((wert, s) => wert - (zeile[spalte]! / kopf[spalte]!) * kopf[s]!)));
  }, anfang);
  return fertig.map((zeile, i) => zeile[n]! / zeile[i]!);
}

export type Drehung = 0 | 90 | 180 | 270;

/** Eine Vierteldrehung nach rechts */
export const weiterDrehen = (drehung: Drehung) => ((drehung + 90) % 360) as Drehung;
