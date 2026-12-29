import { describe, expect, it } from "vitest";
import { empfehlungText, letzterZeitraum } from "./empfehlung.ts";

describe("Empfehlung der Kanzlei", () => {
  it("wählt den letzten abgeschlossenen Zeitraum im Kalenderjahr", () => {
    expect(letzterZeitraum("monat", "2027-01-05", 1)).toEqual({ year: 2026, key: "12" });
    expect(letzterZeitraum("monat", "2026-09-30", 1)).toEqual({ year: 2026, key: "08" });
    expect(letzterZeitraum("quartal", "2026-10-01", 1)).toEqual({ year: 2026, key: "Q3" });
    expect(letzterZeitraum("quartal", "2027-02-01", 1)).toEqual({ year: 2026, key: "Q4" });
    expect(letzterZeitraum("jahr", "2027-02-01", 1)).toEqual({ year: 2026, key: "" });
  });

  it("zählt Quartale und Jahre ab dem Beginn des Wirtschaftsjahres", () => {
    // Wirtschaftsjahr Juli bis Juni, benannt nach dem Jahr des Endes
    expect(letzterZeitraum("monat", "2026-08-10", 7)).toEqual({ year: 2027, key: "07" });
    expect(letzterZeitraum("monat", "2026-07-10", 7)).toEqual({ year: 2026, key: "06" });
    expect(letzterZeitraum("quartal", "2026-10-10", 7)).toEqual({ year: 2027, key: "Q1" });
    expect(letzterZeitraum("quartal", "2026-08-10", 7)).toEqual({ year: 2026, key: "Q4" });
    expect(letzterZeitraum("jahr", "2026-08-10", 7)).toEqual({ year: 2026, key: "" });
  });

  it("nennt die Empfehlung in einer Zeile", () => {
    expect(empfehlungText({ empfehlung: "datev", empfehlungZeitraum: "monat", empfehlungSteuer: "schluessel", empfehlungNotiz: "" })).toBe(
      "DATEV-Buchungsstapel, monatlich, mit Steuerschlüssel",
    );
    expect(empfehlungText({ empfehlung: "saldenliste", empfehlungZeitraum: null, empfehlungSteuer: "schluessel", empfehlungNotiz: "" })).toBe(
      "Saldenliste (CSV)",
    );
  });
});
