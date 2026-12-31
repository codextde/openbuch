import { describe, expect, it } from "vitest";
import { graustufen } from "./bild.ts";
import { type Ecken, groessteBewegung } from "./geometrie.ts";
import { findeBlatt } from "./kanten.ts";
import { testFoto } from "./test-foto.ts";

const ecken = (...z: number[]) => [0, 2, 4, 6].map((i) => ({ x: z[i]!, y: z[i + 1]! })) as Ecken;

const suche = (szene: Parameters<typeof testFoto>[0]) => {
  const foto = testFoto(szene);
  return findeBlatt(graustufen(foto), foto.breite, foto.hoehe);
};

describe("Blatt im Foto finden", () => {
  it.each([
    ["gerade von oben", ecken(0.12, 0.1, 0.88, 0.1, 0.88, 0.9, 0.12, 0.9), {}],
    ["gedreht", ecken(0.25, 0.08, 0.93, 0.2, 0.75, 0.92, 0.07, 0.8), {}],
    ["schräg von vorn", ecken(0.24, 0.15, 0.76, 0.15, 0.92, 0.88, 0.08, 0.88), {}],
    ["schräg und gedreht", ecken(0.2, 0.18, 0.8, 0.1, 0.94, 0.8, 0.1, 0.93), {}],
    ["Bon auf hellem Tisch", ecken(0.32, 0.06, 0.66, 0.08, 0.68, 0.95, 0.3, 0.93), { papier: 235, tisch: 185, rauschen: 4 }],
    ["wenig Licht", ecken(0.14, 0.12, 0.85, 0.1, 0.9, 0.9, 0.1, 0.88), { papier: 110, tisch: 45, rauschen: 10, schatten: 0.45 }],
    ["Tisch heller als das Papier", ecken(0.14, 0.12, 0.85, 0.1, 0.9, 0.9, 0.1, 0.88), { papier: 150, tisch: 230 }],
    ["Bretter mit Fugen", ecken(0.2, 0.18, 0.8, 0.1, 0.94, 0.8, 0.1, 0.93), { fugen: 37 }],
    ["Daumen auf der Kante", ecken(0.14, 0.12, 0.85, 0.1, 0.9, 0.9, 0.1, 0.88), { daumen: { x: 213, y: 170, radius: 26 } }],
    ["quer", ecken(0.08, 0.3, 0.92, 0.28, 0.93, 0.72, 0.07, 0.74), {}],
  ])("%s: alle Ecken auf ein Prozent genau", (_name, wahr, licht) => {
    const gefunden = suche({ ecken: wahr, ...licht });
    expect(gefunden).not.toBeNull();
    expect(groessteBewegung(gefunden!, wahr)).toBeLessThan(0.012);
  });

  it("findet auf einem leeren Tisch nichts", () => {
    expect(suche({ ecken: ecken(0.12, 0.1, 0.88, 0.1, 0.88, 0.9, 0.12, 0.9), papier: 95, schrift: false, rauschen: 12 })).toBeNull();
  });

  it("nimmt bei reinem Rauschen kein Viereck an", () => {
    expect(suche({ ecken: ecken(0, 0, 1, 0, 1, 1, 0, 1), papier: 120, tisch: 120, schrift: false, rauschen: 60 })).toBeNull();
  });
});
