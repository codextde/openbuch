import { describe, expect, it } from "vitest";
import { einzelunternehmenHinzurechnungen } from "../ertragsteuer-konten.ts";
import { documentEuer } from "../euer-beleg.ts";
import { datevFormelKonto } from "../journal-euer-formel.ts";
import { BELEGKATEGORIEN, EXPENSE_CATEGORIES } from "../kontenplan.ts";
import { fruehstueckImZimmerpreis, fruehstueckJeSatz, fruehstuecksteuer } from "./fruehstueck.ts";

describe("Frühstück auf der Hotelrechnung", () => {
  it("nimmt den Steuersatz zum Tag", () => {
    expect(["2020-06-30", "2020-07-01", "2023-12-31", "2024-01-01", "2025-12-31", "2026-01-01"].map(fruehstuecksteuer)).toEqual([
      ...[1900, "geteilt", "geteilt", 1900, 1900, "geteilt"],
    ]);
  });

  it("teilt den Betrag in 70 % Speisen und 30 % Getränke, zusammen auf den Cent", () => {
    expect(fruehstueckJeSatz(20_00, "geteilt")).toEqual([
      { taxRate: 700, brutto: 14_00 },
      { taxRate: 1900, brutto: 6_00 },
    ]);
    const krumm = fruehstueckJeSatz(14_95, "geteilt");
    expect(krumm.map((t) => t.brutto)).toEqual([10_46, 4_49]);
    expect(fruehstueckJeSatz(20_00, 1900)).toEqual([{ taxRate: 1900, brutto: 20_00 }]);
  });

  it("kürzt je Frühstück im Zimmerpreis 20 % der vollen Pauschale", () => {
    expect(fruehstueckImZimmerpreis("2026-12-01")).toBe(5_60);
    expect(fruehstueckImZimmerpreis("2019-12-01")).toBe(4_80);
  });
});

describe("Kategorie „Eigene Verpflegung“", () => {
  const konten = EXPENSE_CATEGORIES.eigeneVerpflegung;

  it("steht nicht unter den Kategorien, die KI und Vorgaben vergeben", () => {
    expect(BELEGKATEGORIEN).not.toContain("eigeneVerpflegung");
  });

  it("zählt in der EÜR nur mit der Vorsteuer, der Rest der Rechnung ganz", () => {
    const totals = { net: 120_00, tax: 8_40, gross: 128_40, taxes: [{ rate: 700, base: 120_00, tax: 8_40 }] };
    const splits = [
      { category: "uebernachtung" as const, taxRate: 700, net: 100_00, tax: 7_00 },
      { category: "eigeneVerpflegung" as const, taxRate: 700, net: 20_00, tax: 1_40 },
    ];
    const zahlung = { kind: "document" as const, date: "2026-12-10", paid: totals.gross, totals, category: "uebernachtung" as const, splits };
    expect(documentEuer(zahlung, 128_40)).toMatchObject({ expenses: [{ category: "uebernachtung", amount: 100_00 }], vorsteuer: 8_40 });
  });

  it.each(["SKR03", "SKR04"] as const)("%s: gehört nicht in die DATEV-Formel und kommt mit Bilanz zum Gewinn dazu", (kr) => {
    expect(datevFormelKonto(kr, konten[kr])).toBe(false);
    expect(einzelunternehmenHinzurechnungen(kr, [{ account: konten[kr], saldo: 20_00 }]).nichtAbziehbar).toBe(20_00);
  });
});
