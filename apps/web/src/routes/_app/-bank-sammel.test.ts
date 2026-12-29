import { describe, expect, it } from "vitest";
import { sammelMeldung, sammelRichtung, sammelVorschau } from "./-bank-sammel.ts";

const umsatz = (open: number, bookingDate = "2026-03-10") => ({ amount: open, open, bookingDate });

describe("Sammelbuchung auf eine Kategorie", () => {
  it("gilt nur für eine Richtung", () => {
    expect(sammelRichtung([umsatz(100), umsatz(200)])).toBe("eingang");
    expect(sammelRichtung([umsatz(-100)])).toBe("ausgang");
    expect(sammelRichtung([umsatz(100), umsatz(-200)])).toBe("gemischt");
  });

  it("rechnet die Steuer je Umsatz, nicht aus der Summe", () => {
    // 0,03 € brutto: je 0,03 netto und 0,00 Steuer; aus der Summe 0,09 € käme 0,01 € Steuer heraus
    const zeilen = sammelVorschau([umsatz(3), umsatz(3), umsatz(3)], { kategorie: "erloese", steuersatz: 1900 }, "SKR03", 1)!;
    expect(zeilen.reduce((s, z) => s + z.betrag, 0)).toBe(9);
    expect(zeilen.find((z) => z.konto === "8400")?.betrag).toBe(9);
  });

  it.each([
    ["SKR03", "4970"],
    ["SKR04", "6855"],
  ] as const)("nennt im %s ein Konto mit der Summe", (kontenrahmen, konto) => {
    const zeilen = sammelVorschau([umsatz(-590), umsatz(-410)], "gebuehren", kontenrahmen, 1)!;
    expect(zeilen).toEqual([expect.objectContaining({ konto, betrag: -1000 })]);
  });
});

describe("Meldung nach einer Sammelaktion", () => {
  it("nennt je Umsatz, warum er nicht gebucht wurde", () => {
    expect(sammelMeldung({ erledigt: 1, fehler: [] }, "gebucht")).toMatchObject({ tone: "ok", text: "1 Umsatz gebucht." });
    const fehler = [{ umsatz: "Telefon vom 01.03.2025, -20,00 €", grund: "Das Jahr 2025 ist abgeschlossen." }];
    expect(sammelMeldung({ erledigt: 2, fehler }, "gebucht").text).toBe(
      "2 Umsätze gebucht, 1 nicht.\nTelefon vom 01.03.2025, -20,00 €: Das Jahr 2025 ist abgeschlossen.",
    );
    expect(sammelMeldung({ erledigt: 0, fehler }, "gebucht")).toMatchObject({ tone: "danger" });
  });
});
