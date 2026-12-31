import { describe, expect, it } from "vitest";
import { fahrtageImMonat, fahrtkostenHoechstens, mahlzeitenBetrag, mahlzeitenwerte } from "./lohnrechner.ts";

describe("Beträge aus Kilometern und Mahlzeiten", () => {
  it("nimmt für den Fahrtkostenzuschuss höchstens die Entfernungspauschale", () => {
    // 23 km an 15 Tagen: ab 2026 0,38 € vom ersten Kilometer an, davor 20 km zu 0,30 € und drei zu 0,38 €
    expect(fahrtkostenHoechstens(2026, 23, 15)).toBe(131_10);
    expect(fahrtkostenHoechstens(2025, 23, 15)).toBe(107_10);
    expect([5, 3, 1].map(fahrtageImMonat)).toEqual([15, 9, 3]);
  });

  it("bewertet Mahlzeiten mit den Sachbezugswerten des Jahres, weniger die Zuzahlung", () => {
    expect(mahlzeitenBetrag(2026, { fruehstueck: 5, hauptmahlzeit: 10 }, 0)).toBe(57_55);
    expect(mahlzeitenBetrag(2027, { fruehstueck: 5, hauptmahlzeit: 10 }, 20_00)).toBe(39_15);
    expect(mahlzeitenBetrag(2026, { fruehstueck: 0, hauptmahlzeit: 2 }, 20_00)).toBe(0);
    // Ein Dreißigstel des Monatswerts von 71 € und 137 € (§ 2 Abs. 6 SvEV)
    expect(mahlzeitenwerte(2026)).toEqual({ fruehstueck: Math.round(71_00 / 30), hauptmahlzeit: Math.round(137_00 / 30) });
    expect(mahlzeitenBetrag(2031, { fruehstueck: 1, hauptmahlzeit: 0 }, 0)).toBeNull();
  });
});
