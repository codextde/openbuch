import type { PageText, Word } from "@speicherstadt/pdf/text-layer";
import { describe, expect, it } from "vitest";
import { ausschnitt, wortImRahmen } from "./rahmen.ts";

const wort = (text: string, x: number, y: number): Word => ({ text, x, y, width: 40, height: 10 });
/** Zwei Spalten: Die Textebene liefert erst die ganze linke */
const BLATT: PageText = {
  width: 200,
  height: 100,
  truncated: false,
  lines: [
    { rotation: 0, words: [wort("Tischlerei", 0, 10), wort("Ahrens", 50, 10)] },
    { rotation: 0, words: [wort("Kiel", 0, 30)] },
    { rotation: 0, words: [wort("Netto", 100, 10), wort("85,50", 150, 11)] },
  ],
};

describe("Rahmen über Wörter", () => {
  it("nimmt die Wörter, deren Mitte darin liegt, in Leserichtung", () => {
    const rahmen = ausschnitt({ x: 0.5, y: 0.45 }, { x: 0, y: 0.05 });
    expect(wortImRahmen(BLATT, rahmen)).toEqual({ text: "Tischlerei Ahrens\nKiel", x: 0, y: 10, width: 90, height: 30 });
    expect(wortImRahmen(BLATT, ausschnitt({ x: 0, y: 0 }, { x: 1, y: 0.25 }))?.text).toBe("Tischlerei Ahrens Netto 85,50");
  });

  it("ein Tippen nimmt das Wort darunter, daneben ist nichts", () => {
    const tippen = (x: number, y: number) => wortImRahmen(BLATT, ausschnitt({ x, y }, { x, y }));
    expect(tippen(0.8, 0.16)?.text).toBe("85,50");
    expect(tippen(0.8, 0.9)).toBeNull();
    expect(wortImRahmen(BLATT, ausschnitt({ x: 0, y: 0.5 }, { x: 1, y: 1 }))).toBeNull();
  });
});
