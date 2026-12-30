import { describe, expect, it } from "vitest";
import { vergleich } from "./vergleich.ts";

describe("Abrechnungen vergleichen", () => {
  it("stellt gleiche Zeilen gegenüber und lässt neue und weggefallene an ihrer Stelle", () => {
    const zeilen = vergleich(
      [
        ["Gehalt", 3000],
        ["Zulage", 100],
        ["Netto", 2000],
      ],
      [
        ["Gehalt", 3000],
        ["Prämie", 500],
        ["Netto", 2300],
      ],
    );
    expect(zeilen.map((z) => [z.label, z.alt, z.neu, z.differenz])).toEqual([
      ["Gehalt", 3000, 3000, 0],
      ["Zulage", 100, null, -100],
      ["Prämie", null, 500, 500],
      ["Netto", 2000, 2300, 300],
    ]);
  });

  it("hält zwei Zeilen mit demselben Namen auseinander", () => {
    const zeilen = vergleich(
      [
        ["Prämie", 100],
        ["Prämie", 200],
      ],
      [["Prämie", 100]],
    );
    expect(zeilen.map((z) => [z.alt, z.neu])).toEqual([
      [100, 100],
      [200, null],
    ]);
  });
});
