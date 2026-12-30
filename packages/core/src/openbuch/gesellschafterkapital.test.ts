import { describe, expect, it } from "vitest";
import { eigenkapital, kapitalkontenentwicklung, kapitalZuordnung, personengesellschaftVortrag, verrechnungZusammen } from "./gesellschafterkapital.ts";

const vortrag = (kr: "SKR03" | "SKR04", salden: Record<string, number>) =>
  Object.fromEntries(
    personengesellschaftVortrag(
      kr,
      Object.entries(salden).map(([account, saldo]) => ({ account, saldo })),
    ),
  );

describe("Kapital der Gesellschafter", () => {
  it("ordnet Kapital-, Privat- und Anteilskonten nach Rolle zu", () => {
    expect(kapitalZuordnung("SKR03", "0880")).toEqual({ rolle: "vollhafter", stelle: "variabel" });
    expect(kapitalZuordnung("SKR03", "1810")).toEqual({ rolle: "vollhafter", stelle: "variabel", privat: true });
    expect(kapitalZuordnung("SKR03", "1910")).toEqual({ rolle: "teilhafter", stelle: "darlehen", privat: true });
    expect(kapitalZuordnung("SKR04", "2580")).toEqual({ rolle: "teilhafter", stelle: "darlehen", privat: true });
    expect(kapitalZuordnung("SKR04", "9560")).toEqual({ rolle: "teilhafter", stelle: "verlust", anteil: true });
    expect(kapitalZuordnung("SKR03", "9560")).toEqual({ rolle: "vollhafter", stelle: "verlust", anteil: true });
    expect(kapitalZuordnung("SKR04", "1800")).toBeNull();
  });

  it("schreibt Gewinnanteile, Entnahmen und Einlagen im neuen Jahr auf die Kapitalkonten", () => {
    // Gewinn 10.000: 6.000 Komplementär, 4.000 Kommanditist; Entnahme 1.000 und 500
    expect(
      vortrag("SKR03", {
        "1200": 1_050_000,
        "0870": -100_000,
        "0900": -100_000,
        "8400": -1_000_000,
        "1800": 100_000,
        "1900": 50_000,
        "9690": 600_000,
        "9580": -600_000,
        "9790": 400_000,
        "9142": -400_000,
      }),
    ).toEqual({ "1200": 1_050_000, "0870": -100_000, "0900": -100_000, "0880": -500_000, "0920": 50_000, "9141": -400_000 });
  });

  it("lässt ein unverteiltes Ergebnis als Vortrag vor Verwendung stehen", () => {
    expect(vortrag("SKR04", { "1800": 300, "4400": -300 })).toEqual({ "1800": 300, "2975": -300 });
    expect(vortrag("SKR04", { "1800": -300, "6805": 300 })).toEqual({ "1800": -300, "2977": 300 });
  });

  it("rechnet Einlagen und Entnahmen der Kommanditisten auf ihr Verrechnungskonto", () => {
    const salden = [
      { account: "1800", saldo: 500 },
      { account: "2070", saldo: 85_000 },
      { account: "2580", saldo: -90_000 },
      { account: "2100", saldo: 700 },
    ];
    expect(verrechnungZusammen("SKR04", salden)).toEqual([
      { account: "1800", saldo: 500 },
      { account: "2070", saldo: -5_000 },
      { account: "2100", saldo: 700 },
    ]);
  });

  it("trennt Einlage, Entnahme, Umbuchung und Ergebnis und geht im Endstand auf", () => {
    const k = kapitalkontenentwicklung("SKR03", [
      { entry: "a", account: "0900", saldo: -10_000, anfang: true },
      { entry: "b", account: "9141", saldo: 3_000, anfang: false },
      { entry: "b", account: "1200", saldo: -3_000, anfang: false },
      { entry: "c", account: "0920", saldo: 2_000, anfang: false },
      { entry: "c", account: "0900", saldo: -2_500, anfang: false },
      { entry: "d", account: "9142", saldo: -7_000, anfang: false },
      { entry: "d", account: "9790", saldo: 7_000, anfang: false },
    ]);
    expect(k.get("fest")).toEqual({ anfang: 10_000, einlagen: 500, entnahmen: 0, ergebnis: 0, umbuchungen: 2_000, ende: 12_500 });
    expect(k.get("darlehen")).toEqual({ anfang: 0, einlagen: 0, entnahmen: 0, ergebnis: 0, umbuchungen: -2_000, ende: -2_000 });
    expect(k.get("variabel")).toEqual({ anfang: 0, einlagen: 0, entnahmen: -3_000, ergebnis: 7_000, umbuchungen: 0, ende: 4_000 });
    expect(eigenkapital(k)).toBe(16_500);
    expect(eigenkapital(k, "anfang")).toBe(10_000);
  });
});
