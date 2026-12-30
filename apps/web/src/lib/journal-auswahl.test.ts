import { describe, expect, it } from "vitest";
import { betragsbereich, journalAdresse, journalPasst, journalSuche, journalTreffer, journalWahl } from "./journal-auswahl.ts";

describe("journalPasst (#3447)", () => {
  it("findet Buchungstext und Kontonamen ohne Punkt, Bindestrich, Leerzeichen oder Akzent", () => {
    expect(journalPasst("A.B.C. Rechnung", ["Büro"], "ABC")).toBe(true);
    expect(journalPasst("Miete", ["A.B.C. Energie"], "ABC")).toBe(true);
    expect(journalPasst("Miete", ["Bank"], "ABC")).toBe(false);
    expect(journalPasst("Straße", ["Bank"], "Strasse")).toBe(true);
    expect(journalPasst("Miete", ["Müller"], "Muller")).toBe(true);
  });

  it("lässt ein leeres Suchfeld alles zeigen", () => {
    expect(journalPasst("Miete", ["Bank"], "")).toBe(true);
    expect(journalPasst("Miete", ["Bank"], "  ")).toBe(true);
  });

  it("vergleicht Datum, Betrag und reine Satzzeichen wörtlich wie bisher", () => {
    expect(journalPasst("Buchung 14.11.2026", ["Bank"], "14.11.2026")).toBe(true);
    expect(journalPasst("Buchung 14112026", ["Bank"], "14.11.2026")).toBe(false);
    expect(journalPasst("Buchung 1.190,00", ["Bank"], "1.190,00")).toBe(true);
    expect(journalPasst("Buchung 1190", ["Bank"], "1.190,00")).toBe(false);
    // Nur Satzzeichen filtern wörtlich, statt jede Buchung zu zeigen
    expect(journalPasst("Miete", ["Bank"], ".")).toBe(false);
    expect(journalPasst("M.i.e.t.e", ["Bank"], ".")).toBe(true);
  });
});

describe("journalWahl", () => {
  const tag = new Date("2026-05-14T10:00:00Z");
  it("nimmt Jahr und Monat als Kalendermonat, auch im abweichenden Wirtschaftsjahr", () => {
    expect(journalWahl({ jahr: 2025, monat: 11 }, 10, tag)).toEqual({ jahr: 2026, art: "m11", zeitraum: { von: "2025-11-01", bis: "2025-11-30" } });
    expect(journalWahl({}, 1, tag)).toEqual({ jahr: 2026, art: "m5", zeitraum: { von: "2026-05-01", bis: "2026-05-31" } });
  });
  it("kennt Quartal, Jahr und Von–bis", () => {
    expect(journalWahl({ jahr: 2026, zeitraum: "q1" }, 10, tag).zeitraum).toEqual({ von: "2025-10-01", bis: "2025-12-31" });
    expect(journalWahl({ jahr: 2026, zeitraum: "jahr" }, 1, tag).zeitraum).toEqual({ von: "2026-01-01", bis: "2026-12-31" });
    expect(journalWahl({ zeitraum: "frei", von: "2025-12-15", bis: "2026-01-15" }, 1, tag)).toMatchObject({
      art: "frei",
      zeitraum: { von: "2025-12-15", bis: "2026-01-15" },
    });
  });
});

describe("vertipptes Jahr", () => {
  it("öffnet den Monat, auch vor dem Jahr 1000 und am Ende der Jahre", () => {
    const tage = (jahr: number, monat: number, beginn = 1) => journalWahl(journalSuche.parse({ jahr, monat }), beginn).zeitraum;
    expect(tage(1026, 11)).toEqual({ von: "1026-11-01", bis: "1026-11-30" });
    expect(tage(26, 2)).toEqual({ von: "0026-02-01", bis: "0026-02-28" });
    expect(tage(9999, 12, 10)).toEqual({ von: "9999-12-01", bis: "9999-12-31" });
    expect(journalWahl(journalSuche.parse({ jahr: 26, zeitraum: "q1" }), 1).zeitraum).toEqual({ von: "0026-01-01", bis: "0026-03-31" });
  });

  it("nimmt kein Jahr, das kein ISO-Datum oder Postgres nicht kennt", () => {
    for (const s of [{ jahr: 0 }, { jahr: 10_000 }, { von: "0000-01-01" }]) expect(journalSuche.safeParse(s).success).toBe(false);
  });
});

describe("journalTreffer", () => {
  const zeile = (account: string, debit: number, credit: number, taxCode: string | null = null) => ({ account, name: "", debit, credit, taxCode });
  const rechnung = {
    description: "RE-1",
    sourceType: "invoice",
    betrag: 11900,
    lines: [zeile("1400", 11900, 0), zeile("8400", 0, 10000, "USt19"), zeile("1776", 0, 1900, "USt19")],
  };
  const miete = { description: "Miete", sourceType: "allocation", betrag: 50000, lines: [zeile("4210", 50000, 0, "keineVSt"), zeile("1200", 0, 50000)] };
  const umbuchung = { description: "Umbuchung", sourceType: "manuell", betrag: 700, lines: [zeile("1360", 700, 0), zeile("1200", 0, 700)] };
  const alle = [rechnung, miete, umbuchung];

  it("filtert nach Steuer", () => {
    expect(journalTreffer(alle, { steuer: "19" })).toEqual([rechnung]);
    expect(journalTreffer(alle, { steuer: "frei" })).toEqual([miete]);
    expect(journalTreffer(alle, { steuer: "ohne" })).toEqual([umbuchung]);
  });
  it("findet einen Betrag brutto und netto, Spannen und Grenzen", () => {
    expect(journalTreffer(alle, { betrag: "119" })).toEqual([rechnung]);
    expect(journalTreffer(alle, { betrag: "100,00" })).toEqual([rechnung]);
    expect(journalTreffer(alle, { betrag: "100–600" })).toEqual([rechnung, miete]);
    expect(journalTreffer(alle, { betrag: "ab 400" })).toEqual([miete]);
    expect(journalTreffer(alle, { betrag: "bis 10" })).toEqual([umbuchung]);
    expect(journalTreffer(alle, { betrag: "kein Betrag" })).toEqual([]);
  });
  it("liest Spannen mit Tausenderpunkt und lehnt verdrehte ab", () => {
    expect(betragsbereich("1.000 bis 2.000,50")).toEqual({ min: 100_000, max: 200_050 });
    expect(betragsbereich("500-100")).toBeNull();
  });
  it("gibt der Datei genau die Auswahl der Seite mit", () => {
    const wahl = journalWahl({ jahr: 2026, zeitraum: "q2" }, 1);
    const adresse = new URL(journalAdresse("csv", wahl, { steuer: "19", betrag: "50–100", nach: "leistung" }), "http://x");
    expect(adresse.pathname).toBe("/api/buchungen/csv");
    expect(journalSuche.parse(Object.fromEntries(adresse.searchParams))).toEqual({
      zeitraum: "frei",
      von: "2026-04-01",
      bis: "2026-06-30",
      steuer: "19",
      betrag: "50–100",
      nach: "leistung",
    });
  });
});
