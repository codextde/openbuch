import { describe, expect, it } from "vitest";
import { artikelartNachEinheit, gtinProblem, kompakteGtin, naechsteArtikelnummer } from "./gtin.ts";

describe("GTIN", () => {
  it("nimmt 8, 12, 13 und 14 Ziffern mit richtiger Prüfziffer", () => {
    // Beispiele der GS1: https://www.gs1.org/services/how-calculate-check-digit-manually
    for (const gtin of ["", "96385074", "614141000036", "4006381333931", "00614141123452"]) expect(gtinProblem(gtin), gtin).toBeNull();
  });

  it("nennt, was nicht stimmt", () => {
    expect(gtinProblem("4006381333932")).toContain("Prüfziffer");
    expect(gtinProblem("400638133393")).toContain("Prüfziffer");
    expect(gtinProblem("40063813339")).toContain("diese hat 11");
    expect(gtinProblem("4006381A33931")).toContain("nur aus Ziffern");
    expect(kompakteGtin("4 006381-333931")).toBe("4006381333931");
  });
});

it("schlägt die nächste Nummer der größten Reihe vor", () => {
  expect(naechsteArtikelnummer(["ART-0009", "ART-0010", "4006381333931", "WS"])).toBe("ART-0011");
  expect(naechsteArtikelnummer(["99", "100"])).toBe("101");
  expect(naechsteArtikelnummer(["Schraube", ""])).toBeNull();
});

it("ordnet eine Einheit der Art zu", () => {
  expect(["Std.", "km", "h", "Minuten", "Stk.", "m²"].map(artikelartNachEinheit)).toEqual([
    "dienstleistung",
    "dienstleistung",
    "dienstleistung",
    "produkt",
    "produkt",
    "produkt",
  ]);
});
