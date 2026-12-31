import { describe, expect, it } from "vitest";
import { dienstwagenSachbezug } from "../lohnabrechnung/dienstwagen.ts";
import { privateUseMonth } from "../private-use.ts";
import { dienstwagenvorteil, hybridReichweite } from "./dienstwagen.ts";

const auto = { einProzent: 300_00, privat: true, km: 30, fahrten: null, nutzungsentgelt: 0 };

describe("dienstwagenvorteil", () => {
  it("rechnet 1 % und 0,03 % je Kilometer", () => {
    // 30.000 € Listenpreis: 300 € und 30 × 9 € = 270 €
    expect(dienstwagenvorteil(auto)).toEqual({ privat: 300_00, wege: 270_00, fahrten: null, nutzungsentgelt: 0, gesamt: 570_00 });
  });

  it.each([
    [42_000_00, 15],
    [45_678_90, 23],
    [19_999_99, 0],
  ])("kommt beim Verbrenner auf denselben Betrag wie die Lohnabrechnung: %i Cent, %i km", (listenpreis, km) => {
    const { withdrawal } = privateUseMonth({ drive: "verbrenner", listPrice: listenpreis, rate: 100, vat: false });
    const lohn = dienstwagenSachbezug({ listenpreis, entfernungKm: km, antrieb: "verbrenner", ab: "2026-01-01", bis: null });
    expect(dienstwagenvorteil({ ...auto, einProzent: withdrawal, km })).toMatchObject({ privat: lohn.privat, wege: lohn.fahrten });
  });

  // BMF v. 3.3.2022, BStBl I S. 232, Rn. 13, Beispiel 1: 14 Fahrten 0,028 %, 19 Fahrten 0,038 %, im Dezember zählt nur noch eine
  it.each([
    [14, 0, 14, 252_00],
    [19, 84, 19, 342_00],
    [4, 179, 1, 18_00],
    [10, 180, 0, 0],
  ])("Einzelbewertung: %i Fahrten nach %i im Jahr zählen als %i", (imMonat, vorher, fahrten, wege) => {
    expect(dienstwagenvorteil({ ...auto, fahrten: { imMonat, vorher } })).toMatchObject({ fahrten, wege, gesamt: 300_00 + wege });
  });

  it("zählt ohne Privatfahrten nur die Wege", () => {
    expect(dienstwagenvorteil({ ...auto, privat: false })).toMatchObject({ privat: 0, wege: 270_00, gesamt: 270_00 });
  });

  it("zieht das Nutzungsentgelt ab, höchstens bis null", () => {
    expect(dienstwagenvorteil({ ...auto, nutzungsentgelt: 100_00 }).gesamt).toBe(470_00);
    expect(dienstwagenvorteil({ ...auto, nutzungsentgelt: 900_00 })).toMatchObject({ nutzungsentgelt: 570_00, gesamt: 0 });
  });
});

// § 6 Abs. 1 Nr. 4 Satz 2 Nr. 2 (angeschafft bis 2021), Nr. 4 (bis 2024) und Nr. 5 EStG (bis 2030)
it("verlangt vom Plug-in-Hybrid je nach Anschaffung 40, 60 oder 80 km", () => {
  expect(["2019-01-01", "2021-12-31", "2022-01-01", "2024-12-31", "2025-01-01"].map(hybridReichweite)).toEqual([40, 40, 60, 60, 80]);
});
