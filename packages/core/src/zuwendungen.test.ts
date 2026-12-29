import { describe, expect, it } from "vitest";
import { zuwendungsarten, zuwendungsgrenze } from "./zuwendungen.ts";

describe("Freigrenzen für Geschenke und Leistungen an Mitarbeiter", () => {
  it("Geschenke: 50 € in Wirtschaftsjahren, die nach dem 31.12.2023 beginnen", () => {
    expect(zuwendungsgrenze("geschenk", "2023-01-01")).toBe(35_00);
    // Abweichendes Wirtschaftsjahr 2023/2024: noch die alte Grenze
    expect(zuwendungsgrenze("geschenk", "2023-07-01")).toBe(35_00);
    expect(zuwendungsgrenze("geschenk", "2024-01-01")).toBe(50_00);
  });

  it("Sachbezüge: 50 € im Monat ab 2022", () => {
    expect(zuwendungsgrenze("mitarbeiter", "2021-12-01")).toBe(44_00);
    expect(zuwendungsgrenze("mitarbeiter", "2022-01-01")).toBe(50_00);
  });

  it("fragt nur bei Geschenken und freiwilligen Leistungen nach Empfängern", () => {
    expect(zuwendungsarten(["buero", null])).toEqual([]);
    expect(zuwendungsarten(["personalFreiwillig", "geschenke", "geschenkeNichtAbziehbar"])).toEqual(["geschenk", "mitarbeiter"]);
  });
});
