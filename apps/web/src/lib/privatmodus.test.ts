import { describe, expect, it } from "vitest";
import { betraegeIn } from "./privatmodus.ts";

const treffer = (text: string) => betraegeIn(text).map(([von, bis]) => text.slice(von, bis));

describe("Beträge ausblenden: was als Betrag gilt", () => {
  it.each([
    ["1.234,56\u00a0€", ["1.234,56"]],
    ["-12,00 €", ["-12,00"]],
    ["\u221245,90\u00a0€ überfällig", ["\u221245,90"]],
    ["offene Zahllast 3.000,00\u00a0€ – es fehlen 12,50\u00a0€", ["3.000,00", "12,50"]],
    ["500 €", ["500"]],
    ["10.000 €", ["10.000"]],
    ["12,5 T€", ["12,5"]],
    ["1.071,00", ["1.071,00"]],
    ["Zusammen 1.234,56.", ["1.234,56"]],
    ["Rechnung über 100,00, fällig am 05.03.2026", ["100,00"]],
    ["1234,56; 7,00)", ["1234,56", "7,00"]],
    ["zwischen 1.000 € und 2.500,50 €.", ["1.000", "2.500,50"]],
  ])("%s", (text, erwartet) => {
    expect(treffer(text)).toEqual(erwartet);
  });

  it.each([
    "29.12.2026",
    "RE-2026-0042",
    "19 %",
    "7,00 %",
    "3 Rechnungen",
    "Kz 81",
    "§ 4 Abs. 3 EStG",
    "31.12.",
    "10:45 Uhr",
    "SKR03 8400",
    "12.345",
    "7,00 %.",
    "Version 1.2,3",
  ])("%s ist kein Betrag", (text) => {
    expect(treffer(text)).toEqual([]);
  });

  it("in einer Zelle mit data-betrag zählt jede Zahl, auch ganze Euro", () => {
    for (const text of ["12.345", "2.500", "-120", "\u22121.000", "0"]) expect(betraegeIn(text, true)).toEqual([[0, text.length]]);
    expect(betraegeIn("–", true)).toEqual([]);
  });
});
