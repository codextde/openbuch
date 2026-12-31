import { describe, expect, it } from "vitest";
import { type Anzahlungszeile, anzahlungFehlt, offeneAnzahlungen } from "./anzahlung.ts";

const zeile = (datum: string, net: number, taxRate = 1900): Anzahlungszeile => ({ documentId: `d-${datum}`, datum, text: `AR ${datum}`, taxRate, net });

describe("Offene geleistete Anzahlungen", () => {
  it("ein Abzug zehrt die älteste zuerst auf", () => {
    const offen = offeneAnzahlungen([zeile("2026-03-01", 500_00), zeile("2026-01-01", 300_00), zeile("2026-05-01", -400_00)]);
    expect(offen.map((z) => [z.datum, z.net])).toEqual([["2026-03-01", 400_00]]);
  });
  it("jeder Steuersatz für sich", () => {
    const offen = offeneAnzahlungen([zeile("2026-01-01", 300_00), zeile("2026-01-02", 100_00, 700), zeile("2026-05-01", -300_00)]);
    expect(offen.map((z) => [z.taxRate, z.net])).toEqual([[700, 100_00]]);
  });
});

describe("Was am Beleg fehlt", () => {
  const anzahlung = { category: "geleisteteAnzahlung", taxRate: 1900, net: 500_00 };
  const basis = { positionen: [anzahlung], bilanz: true, mitVorsteuer: true, leistungSteht: true, offen: [] };
  it("nichts ohne Anzahlung und nichts, wenn die Leistung aussteht", () => {
    expect(anzahlungFehlt({ ...basis, bilanz: false, positionen: [{ ...anzahlung, category: "software" }] })).toEqual([]);
    expect(anzahlungFehlt(basis)).toEqual([]);
  });
  it("in der EÜR gibt es keine", () => {
    expect(anzahlungFehlt({ ...basis, bilanz: false })[0]).toContain("nur, wenn du bilanzierst");
  });
  it("ohne künftige Leistung zählte die Vorsteuer sofort", () => {
    expect(anzahlungFehlt({ ...basis, leistungSteht: false })[0]).toContain("wann geleistet wird");
    expect(anzahlungFehlt({ ...basis, leistungSteht: false, mitVorsteuer: false })).toEqual([]);
  });
  it("nicht mehr abziehen, als zum selben Satz offen ist", () => {
    const abzug = {
      ...basis,
      leistungSteht: false,
      positionen: [
        { category: "software", taxRate: 1900, net: 900_00 },
        { ...anzahlung, net: -500_00 },
      ],
    };
    expect(anzahlungFehlt({ ...abzug, offen: [{ taxRate: 1900, net: 500_00 }] })).toEqual([]);
    expect(
      anzahlungFehlt({
        ...abzug,
        offen: [
          { taxRate: 1900, net: 400_00 },
          { taxRate: 700, net: 100_00 },
        ],
      }),
    ).toEqual(["Bei diesem Lieferanten sind zu 19 % nur 400,00\u00a0€ netto Anzahlung offen, abgezogen sind 500,00\u00a0€"]);
  });
});
