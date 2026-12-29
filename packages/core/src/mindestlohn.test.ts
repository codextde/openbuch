import { describe, expect, it } from "vitest";
import { mindestlohn, mindestlohnImMonat } from "./mindestlohn.ts";
import { sozialversicherungJahr } from "./sozialversicherung/index.ts";

describe("Mindestlohn", () => {
  it("rechnet aus der Wochenarbeitszeit den Monatslohn, der ihn erreicht", () => {
    // 40 Stunden: 14,60 € × 40 × 52 / 12 = 2.530,67 €
    expect(mindestlohnImMonat(2027, 4000)).toBe(2530_67);
    expect(mindestlohnImMonat(2026, 4000)).toBe(2409_34);
    expect(mindestlohnImMonat(2027, 750)).toBe(474_50);
  });

  it("sagt ohne Arbeitszeit und für Jahre ohne Wert nichts", () => {
    expect(mindestlohnImMonat(2027, 0)).toBeNull();
    expect(mindestlohnImMonat(2028, 4000)).toBeNull();
  });

  it("passt zur Geringfügigkeitsgrenze: Mindestlohn × 130 / 3, aufgerundet auf volle Euro (§ 8 Abs. 1a SGB IV)", () => {
    for (const jahr of [2025, 2026, 2027]) {
      expect(sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze).toBe(Math.ceil((mindestlohn(jahr)! * 130) / 300) * 100);
    }
  });
});
