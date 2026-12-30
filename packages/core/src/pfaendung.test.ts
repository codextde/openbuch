import { describe, expect, it } from "vitest";
import { pfaendungsfrei } from "./pfaendung.ts";

/** Tabelle ab 1. Juli 2026: bei 2.000,00 € und keiner Unterhaltspflicht sind 7/10 von 412,60 € pfändbar */
describe("Pfändungsfreier Lohn (§ 850c ZPO)", () => {
  it("rechnet den Mehrbetrag über dem Grundbetrag nach Zehnteln", () => {
    expect(pfaendungsfrei(1500_00, 0, 2026, 12)).toBe(1500_00);
    expect(pfaendungsfrei(2000_00, 0, 2026, 12)).toBe(1587_40 + Math.round(412_60 * 0.3));
    expect(pfaendungsfrei(2009_99, 0, 2026, 12)).toBe(pfaendungsfrei(2000_00, 0, 2026, 12));
    expect(pfaendungsfrei(3000_00, 2, 2026, 12)).toBe(1587_40 + 597_42 + 332_83 + Math.round(482_35 * 0.6));
  });

  it("nimmt die Beträge ab ihrem Juli und lässt frühere Monate offen", () => {
    expect(pfaendungsfrei(2000_00, 0, 2026, 6)).toBe(1555_00 + Math.round(445_00 * 0.3));
    expect(pfaendungsfrei(2000_00, 0, 2025, 6)).toBeNull();
  });

  it("lässt über der Obergrenze alles pfändbar", () => {
    expect(pfaendungsfrei(9000_00, 0, 2026, 8)).toBe(pfaendungsfrei(4866_30, 0, 2026, 8));
  });
});
