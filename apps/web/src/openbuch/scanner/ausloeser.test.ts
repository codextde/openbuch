import { describe, expect, it } from "vitest";
import { ausloeser } from "./ausloeser.ts";
import type { Ecken } from "./geometrie.ts";

const blatt = (links: number, breite = 0.7): Ecken => [
  { x: links, y: 0.1 },
  { x: links + breite, y: 0.1 },
  { x: links + breite, y: 0.9 },
  { x: links, y: 0.9 },
];

/** Alle 150 ms ein Bild; gibt zurück, beim wievielten ausgelöst wurde */
function bilder(regler: ReturnType<typeof ausloeser>, folge: (Ecken | null)[], ab = 0) {
  return folge.map((ecken, i) => regler.sieht(ecken, ab + i * 150));
}
const oft = <T>(n: number, wert: T): T[] => Array.from({ length: n }, () => wert);

describe("Selbst auslösen", () => {
  it("löst erst aus, wenn das Blatt knapp eine Sekunde ruhig liegt", () => {
    const stand = bilder(ausloeser(), [null, ...oft(8, blatt(0.1))]);
    expect(stand[0]).toBe("sucht");
    expect(stand.indexOf("ausloesen")).toBe(7);
  });

  it("wartet, solange die Hand wandert, und bittet bei einem kleinen Blatt um weniger Abstand", () => {
    expect(
      bilder(
        ausloeser(),
        Array.from({ length: 20 }, (_, i) => blatt(0.05 + i * 0.012)),
      ),
    ).not.toContain("ausloesen");
    expect(bilder(ausloeser(), oft(20, blatt(0.1, 0.15)))).toEqual(oft(20, "naeher"));
  });

  it("nimmt dieselbe Seite nicht noch einmal, auch wenn das Blatt kurz verloren geht", () => {
    const regler = ausloeser();
    regler.aufgenommen(blatt(0.1));
    expect(bilder(regler, [blatt(0.1), null, blatt(0.11), null, null, ...oft(20, blatt(0.1))])).toEqual(oft(25, "aufgenommen"));
  });

  it("ist wieder bereit, wenn das Blatt weg war oder ein anderes daliegt", () => {
    const weg = ausloeser();
    weg.aufgenommen(blatt(0.1));
    expect(bilder(weg, [...oft(4, null), ...oft(8, blatt(0.1))])).toContain("ausloesen");
    const anderes = ausloeser();
    anderes.aufgenommen(blatt(0.05));
    expect(bilder(anderes, oft(8, blatt(0.25)))).toContain("ausloesen");
  });
});
