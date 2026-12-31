import { describe, expect, it } from "vitest";
import { begradigen, type Bild, filtern, gedreht, graustufen, neuesBild, schwarzePunkte } from "./bild.ts";
import { type Ecken, zielgroesse } from "./geometrie.ts";
import { testFoto } from "./test-foto.ts";

const SCHRAEG: Ecken = [
  { x: 0.2, y: 0.18 },
  { x: 0.8, y: 0.1 },
  { x: 0.94, y: 0.8 },
  { x: 0.1, y: 0.93 },
];
const grauBei = (bild: Bild, x: number, y: number) => graustufen(bild)[Math.floor(y * bild.hoehe) * bild.breite + Math.floor(x * bild.breite)]!;

/** Das Blatt aus test-foto.ts, begradigt: oben und unten leer, dazwischen Zeilen alle 9 mm */
function blatt() {
  const foto = testFoto({ groesse: { breite: 900, hoehe: 1200 }, ecken: SCHRAEG, rauschen: 3, schatten: 0.45 });
  return begradigen(foto, SCHRAEG, { breite: 630, hoehe: 891 });
}

describe("Begradigen", () => {
  it("legt das schräge Blatt gerade: Zeilen und Ränder stehen, wo sie auf dem Papier sind", () => {
    const bild = blatt();
    // Rand ohne Schrift, bis in die Ecken Papier und kein Tisch
    for (const [x, y] of [
      [0.03, 0.03],
      [0.97, 0.03],
      [0.03, 0.97],
      [0.97, 0.97],
    ] as const)
      expect(grauBei(bild, x, y)).toBeGreaterThan(115);
    // Zeile bei 45 mm bis 48 mm von 297 mm, ab 22 mm von 210 mm: dort ist es dunkel, 4 mm darunter nicht
    const zeile = (mm: number) => {
      const y = Math.floor((mm / 297) * bild.hoehe) * bild.breite;
      return Math.min(...graustufen(bild).slice(y + Math.floor(bild.breite * 0.12), y + Math.floor(bild.breite * 0.4)));
    };
    expect(zeile(46.5)).toBeLessThan(60);
    expect(zeile(51)).toBeGreaterThan(110);
  });

  it("macht aus fast A4 genau A4 und lässt einen Bon schmal", () => {
    const foto = { breite: 3000, hoehe: 4000 };
    const a4 = zielgroesse(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.1 },
        { x: 0.9, y: 0.92 },
        { x: 0.1, y: 0.92 },
      ],
      foto,
      2339,
    );
    expect(a4).toEqual({ breite: 1654, hoehe: 2339 });
    const bon = zielgroesse(
      [
        { x: 0.4, y: 0.1 },
        { x: 0.6, y: 0.1 },
        { x: 0.6, y: 0.9 },
        { x: 0.4, y: 0.9 },
      ],
      foto,
      2339,
    );
    expect(bon.hoehe / bon.breite).toBeCloseTo(3200 / 600, 1);
  });
});

describe("Drehen", () => {
  it("dreht viermal zum Anfang zurück und legt die Ecke richtig", () => {
    const bild = neuesBild({ breite: 3, hoehe: 2 });
    bild.daten.set([9, 0, 0, 255], 0);
    const rechts = gedreht(bild, 90);
    expect([rechts.breite, rechts.hoehe]).toEqual([2, 3]);
    // Oben links wandert mit einer Drehung nach rechts nach oben rechts
    expect(rechts.daten[4]).toBe(9);
    expect(gedreht(gedreht(rechts, 180), 90).daten).toEqual(bild.daten);
    expect(gedreht(rechts, 270).daten).toEqual(bild.daten);
  });
});

describe("Filter", () => {
  it("Farbe macht das Papier trotz Schatten überall weiß und lässt Schrift dunkel und Rot rot", () => {
    const bild = blatt();
    const mitte = (Math.floor(bild.hoehe * 0.05) * bild.breite + Math.floor(bild.breite / 2)) * 4;
    for (let dy = 0; dy < 12; dy++) for (let dx = 0; dx < 12; dx++) bild.daten.set([150, 30, 30, 255], mitte + (dy * bild.breite + dx) * 4);
    const hell = filtern(bild, "farbe");
    for (const x of [0.04, 0.5, 0.95]) expect(grauBei(hell, x, 0.95)).toBeGreaterThan(245);
    const rot = mitte + (6 * bild.breite + 6) * 4;
    expect(hell.daten[rot]! - hell.daten[rot + 1]!).toBeGreaterThan(90);
    expect(Math.min(...graustufen(hell))).toBeLessThan(80);
  });

  it("Schwarz-Weiß kennt nur zwei Farben und schwärzt den Schatten nicht", () => {
    const bild = blatt();
    const punkte = schwarzePunkte(bild);
    const anteil = punkte.reduce((summe, wert) => summe + wert, 0) / punkte.length;
    expect(anteil).toBeGreaterThan(0.03);
    expect(anteil).toBeLessThan(0.2);
    expect([...new Set(graustufen(filtern(bild, "schwarzweiss")))].sort((a, b) => a - b)).toEqual([0, 255]);
    // Die dunkelste Ecke des Fotos ist leeres Papier
    expect(grauBei(filtern(bild, "schwarzweiss"), 0.96, 0.96)).toBe(255);
  });
});
