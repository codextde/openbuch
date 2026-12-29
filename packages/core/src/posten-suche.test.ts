import { describe, expect, it } from "vitest";
import type { OpenItem } from "./matching.ts";
import { anteiligVerteilen, ordnePosten, passtZurSuche, suchworte, verteilungsstand } from "./posten-suche.ts";

const posten = (teil: Partial<OpenItem> & { gesamt?: number }): OpenItem & { gesamt: number | null } => ({
  type: "invoice",
  id: teil.number ?? "x",
  number: "RE-2026-014",
  date: "2026-11-10",
  open: 59_000,
  partyName: "Müller & Söhne GmbH",
  partyIbans: [],
  gesamt: 119_000,
  ...teil,
});

describe("offene Posten suchen", () => {
  const findet = (suche: string, item = posten({})) => passtZurSuche(item, suchworte(suche));

  it("findet Nummer mit und ohne Trennzeichen, Namen ohne Umlaute und Bestellnummern", () => {
    expect(findet("RE-2026-014")).toBe(true);
    expect(findet("re2026014")).toBe(true);
    expect(findet("2026-015")).toBe(false);
    expect(findet("muller sohne")).toBe(true);
    expect(findet("MÜLLER")).toBe(true);
    expect(findet("PO-77", posten({ orderReferences: ["PO-77123"] }))).toBe(true);
  });

  it("findet offenen und ganzen Betrag, mit und ohne Nachkommastellen", () => {
    expect(findet("590")).toBe(true);
    expect(findet("590,00 €")).toBe(true);
    expect(findet("1.190,00")).toBe(true);
    expect(findet("1190")).toBe(true);
    expect(findet("-590", posten({ open: -59_000 }))).toBe(true);
    expect(findet("590,01")).toBe(false);
  });

  it("verlangt jedes Wort, gleich in welchem Feld", () => {
    expect(findet("müller 1190")).toBe(true);
    expect(findet("müller 1191")).toBe(false);
    expect(findet("  ")).toBe(true);
  });
});

describe("offene Posten ordnen", () => {
  it("stellt Vorschläge voran, dann den genauen Betrag, dann das nächste Datum, zuletzt die Gegenrichtung", () => {
    const a = posten({ number: "alt", date: "2026-01-01", open: 10_000 });
    const nah = posten({ number: "nah", date: "2026-11-30", open: 20_000 });
    const exakt = posten({ number: "exakt", date: "2026-02-01", open: 50_000 });
    const vorschlag = posten({ number: "vorschlag", date: "2025-01-01", open: 70_000 });
    const gegen = posten({ number: "gegen", date: "2026-12-01", open: -500 });
    const geordnet = ordnePosten({ amount: 50_000, bookingDate: "2026-12-01" }, [a, gegen, nah, exakt, vorschlag], [{ item: vorschlag, reasons: ["Nummer"] }]);
    expect(geordnet.map((p) => p.number)).toEqual(["vorschlag", "exakt", "nah", "alt", "gegen"]);
    expect(geordnet[0]!.gruende).toEqual(["Nummer"]);
    expect(geordnet[1]!.gruende).toEqual([]);
  });
});

describe("Umsatz auf mehrere Posten verteilen", () => {
  it("nennt, was fehlt oder zu viel ist, bei Eingang und Ausgang", () => {
    expect(verteilungsstand(10_000, 10_000)).toEqual({ art: "passt" });
    expect(verteilungsstand(12_000, 10_000)).toEqual({ art: "zuViel", betrag: 2_000 });
    expect(verteilungsstand(6_500, 10_000)).toEqual({ art: "offen", betrag: 3_500 });
    expect(verteilungsstand(-12_000, -10_000)).toEqual({ art: "zuViel", betrag: 2_000 });
    expect(verteilungsstand(-6_500, -10_000)).toEqual({ art: "offen", betrag: 3_500 });
  });

  it("verteilt anteilig auf den Cent genau", () => {
    expect(anteiligVerteilen(10_000, [{ open: 10_000 }, { open: 10_000 }, { open: 10_000 }])).toEqual([3_334, 3_333, 3_333]);
    expect(anteiligVerteilen(-10_000, [{ open: -15_000 }, { open: -5_000 }])).toEqual([-7_500, -2_500]);
  });

  it("lässt eine Gutschrift ganz stehen und verteilt den höheren Rest", () => {
    // 100,00 € gezahlt, 20,00 € Gutschrift verrechnet: 120,00 € für zwei Rechnungen über zusammen 160,00 €
    expect(anteiligVerteilen(10_000, [{ open: 12_000 }, { open: 4_000 }, { open: -2_000 }])).toEqual([9_000, 3_000, -2_000]);
  });

  it("verteilt nicht, wenn alle Posten zusammen in die Zahlung passen", () => {
    expect(anteiligVerteilen(10_000, [{ open: 4_000 }, { open: 5_000 }])).toBeNull();
    expect(anteiligVerteilen(10_000, [])).toBeNull();
  });

  it("rechnet auch mit sehr hohen Beträgen genau", () => {
    const teile = anteiligVerteilen(900_000_000_001, [{ open: 900_000_000_000 }, { open: 900_000_000_001 }])!;
    expect(teile.reduce((s, t) => s + t, 0)).toBe(900_000_000_001);
  });
});
