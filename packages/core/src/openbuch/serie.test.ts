import { describe, expect, it } from "vitest";
import { pricedAmount } from "../exact-price.ts";
import { fillPlaceholders, invoiceRecurrenceSchedule, invoiceServicePeriod, nthRecurrenceDate, servicePeriodChoice, servicePeriodModes } from "../recurring.ts";
import { ersetzungen, fehlendeWerte, ohneWert, ohneZahlungszeile, rabattImPreis, serienmailFehler, serienrhythmus, zeitraumAlsPlatzhalter } from "./serie.ts";

describe("Leistungszeitraum von Termin zu Termin", () => {
  it("zählt vom Rechnungstag bis zum Tag vor dem nächsten Termin oder rückwärts", () => {
    expect(invoiceServicePeriod("2026-11-10", "P1M", "ab-termin")).toEqual({ from: "2026-11-10", to: "2026-12-09" });
    expect(invoiceServicePeriod("2026-11-10", "P1M", "bis-termin")).toEqual({ from: "2026-10-10", to: "2026-11-09" });
    expect(invoiceServicePeriod("2026-11-10", "P3M", "ab-termin")).toEqual({ from: "2026-11-10", to: "2027-02-09" });
    expect(invoiceServicePeriod("2026-11-10", "P1Y", "bis-termin")).toEqual({ from: "2025-11-10", to: "2026-11-09" });
    expect(fillPlaceholders("{zeitraum}", { from: "2026-11-10", to: "2026-12-09" })).toBe("10.11.2026 – 09.12.2026");
  });

  it("lässt am Monatsende keine Lücke und keine Überschneidung", () => {
    for (const modus of ["ab-termin", "bis-termin"] as const) {
      const perioden = [0, 1, 2, 3, 4].map((n) => {
        const termin = nthRecurrenceDate("2027-01-31", "P1M", 31, n);
        return invoiceRecurrenceSchedule(termin, "P1M", modus, 31)!.period!;
      });
      for (const [i, periode] of perioden.slice(1).entries())
        expect(new Date(periode.from).getTime() - new Date(perioden[i]!.to).getTime(), `${modus} ${periode.from}`).toBe(86_400_000);
    }
  });

  it("ist bei Wochen der laufende und der vergangene Zeitraum und steht dort nicht zur Wahl", () => {
    expect(invoiceServicePeriod("2026-11-23", "P2W", "ab-termin")).toEqual(invoiceServicePeriod("2026-11-23", "P2W", "laufend"));
    expect(invoiceServicePeriod("2026-11-23", "P2W", "bis-termin")).toEqual(invoiceServicePeriod("2026-11-23", "P2W", "vorher"));
    expect(servicePeriodChoice("bis-termin", "P2W")).toBe("vorher");
    expect(servicePeriodChoice("bis-termin", "P3M")).toBe("bis-termin");
    expect(Object.keys(servicePeriodModes("P2W"))).not.toContain("ab-termin");
  });
});

describe("Vorlage aus einer Rechnung", () => {
  it("erkennt Intervall und Zeitraum aus dem Leistungszeitraum der Rechnung", () => {
    expect(serienrhythmus("2026-11-03", { from: "2026-11-01", to: "2026-11-30" })).toEqual({ recurrence: "P1M", servicePeriod: "laufend" });
    expect(serienrhythmus("2026-12-31", { from: "2026-10-01", to: "2026-12-31" })).toEqual({ recurrence: "P3M", servicePeriod: "bis" });
    expect(serienrhythmus("2027-01-04", { from: "2026-01-01", to: "2026-12-31" })).toEqual({ recurrence: "P1Y", servicePeriod: "vorher" });
    expect(serienrhythmus("2026-11-10", { from: "2026-11-10", to: "2026-12-09" })).toEqual({ recurrence: "P1M", servicePeriod: "ab-termin" });
    expect(serienrhythmus("2026-11-10", { from: "2026-11-02", to: "2026-11-19" })).toEqual({ recurrence: "P1M", servicePeriod: "laufend" });
    expect(serienrhythmus("2026-11-10", null)).toEqual({ recurrence: "P1M", servicePeriod: "keiner" });
  });

  it("macht aus dem Monat der Rechnung den Platzhalter, aus anderen Monaten nicht", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    expect(zeitraumAlsPlatzhalter("Wartung November 2026, Vertrag vom Mai 2026", november)).toBe("Wartung {zeitraum}, Vertrag vom Mai 2026");
    const quartal = { from: "2026-10-01", to: "2026-12-31" };
    expect(zeitraumAlsPlatzhalter("Wartung Oktober – Dezember 2026 (Q4 2026)", quartal)).toBe("Wartung {zeitraum} ({quartal} {jahr})");
    expect(zeitraumAlsPlatzhalter("Wartung November 2026", null)).toBe("Wartung November 2026");
  });

  it("rechnet Positions- und Gesamtrabatt in den Einzelpreis", () => {
    const { lines, abweichung } = rabattImPreis(
      [
        { quantity: 2000, unitPrice: 10_000, taxRate: 1900, discount: { kind: "prozent", value: 1000 } },
        { quantity: 1000, unitPrice: 5000, taxRate: 700 },
      ],
      { kind: "prozent", value: 1000 },
    );
    expect(lines).toEqual([
      { quantity: 2000, unitPrice: 8100, unitPriceExact: null, taxRate: 1900 },
      { quantity: 1000, unitPrice: 4500, unitPriceExact: null, taxRate: 700 },
    ]);
    expect(abweichung).toBe(0);
  });

  it("nennt den Cent, der mit vier Nachkommastellen nicht aufgeht, und lässt Positionen ohne Rabatt, wie sie sind", () => {
    const position = { quantity: 3000, unitPrice: 3333, unitPriceExact: 333_333, taxRate: 1900 };
    expect(rabattImPreis([position], null)).toEqual({ lines: [position], abweichung: 0 });
    const viele = rabattImPreis([{ quantity: 9_999_999, unitPrice: 1000, taxRate: 1900 }], { kind: "betrag", value: 1 });
    expect(viele.abweichung).toBe(pricedAmount(9_999_999, viele.lines[0]!) - (pricedAmount(9_999_999, { unitPrice: 1000 }) - 1));
  });
});

describe("E-Mail der Vorlage", () => {
  it("meldet Platzhalter ohne Wert und unbekannte; {zahlbar} darf leer sein", () => {
    const werte = { anrede: "Sehr geehrte Frau Lorenz", ansprechpartner: "", zahlbar: "", nummer: "2026-001" };
    expect(ohneWert("{anrede}, Rechnung {nummer}{zahlbar}", werte)).toEqual([]);
    expect(ohneWert("Hallo {ansprechpartner}, {ansprechpartner} und {numer}", werte)).toEqual(["ansprechpartner", "numer"]);
    expect(ohneWert("{zahlbar}", {})).toEqual(["zahlbar"]);
    expect(ohneWert("Grüße {absender}", { absender: "" })).toEqual([]);
  });

  it("prüft den eigenen Text je Feld", () => {
    expect(serienmailFehler({ subject: "Wartung {zeitraum}", body: "{anrede}, Rechnung {nummer}" })).toEqual({ mailSubject: null, mailBody: null });
    expect(serienmailFehler({ subject: " ", body: "{gueltig} und {stufe}" })).toEqual({
      mailSubject: "Betreff der E-Mail fehlt.",
      mailBody: "{gueltig} und {stufe} gibt es in der E-Mail nicht.",
    });
  });
});

describe("feste Daten im Text", () => {
  const september = { from: "2026-09-01", to: "2026-09-30" };

  it("lässt ein Datum mit Tag stehen", () => {
    for (const text of ["Vertrag vom 15. September 2026", "Vertrag vom 15.September 2026", "Termine 15./16. September 2026"]) {
      expect(zeitraumAlsPlatzhalter(text, september)).toBe(text);
    }
    expect(zeitraumAlsPlatzhalter("Wartung September 2026 (Vertrag vom 1. September 2026)", september)).toBe(
      "Wartung {zeitraum} (Vertrag vom 1. September 2026)",
    );
    expect(zeitraumAlsPlatzhalter("Nr. 3: September 2026", september)).toBe("Nr. 3: {zeitraum}");
  });

  it("nennt jede ersetzte Zeile einmal", () => {
    const texte = ["Wartung September 2026", "Kunde seit September 2026\nDanke", "Wartung September 2026"].map((vorher) => ({
      vorher,
      nachher: zeitraumAlsPlatzhalter(vorher, september),
    }));
    expect(ersetzungen(texte)).toEqual([
      "Aus „Wartung September 2026“ wird „Wartung {zeitraum}“.",
      "Aus „Kunde seit September 2026“ wird „Kunde seit {zeitraum}“.",
    ]);
  });
});

describe("ohneZahlungszeile", () => {
  it("nimmt die Zeile ohne Zahlungslink heraus, mit ihrer Ankündigung", () => {
    expect(ohneZahlungszeile("Hallo,\n\nBezahle hier:\n{zahlungslink}\n\nGruß", { zahlungslink: "" })).toBe("Hallo,\n\nGruß");
    expect(ohneZahlungszeile("Hallo\nBezahlen: {zahlungslink}\nGruß", {})).toBe("Hallo\nGruß");
    expect(ohneZahlungszeile("Bezahlen: {zahlungslink}", { zahlungslink: "https://x.example" })).toBe("Bezahlen: {zahlungslink}");
    // An anderen Text geklebt ist es keine eigene Zahlungszeile: Dann sieht eine Person nach
    expect(ohneZahlungszeile("Link<{zahlungslink}>", {})).toBe("Link<{zahlungslink}>");
    expect(fehlendeWerte({ subject: "", body: "Link<{zahlungslink}>" }, {})).toEqual(["zahlungslink"]);
  });

  it("hält die E-Mail deshalb nicht auf, im Betreff und bei anderen Platzhaltern schon", () => {
    const werte = { zahlungslink: "", kundennummer: "", nummer: "7" };
    expect(fehlendeWerte({ subject: "Rechnung {nummer}", body: "{zahlungslink}\n{kundenlink}" }, werte)).toEqual([]);
    expect(fehlendeWerte({ subject: "{zahlungslink}", body: "{kundennummer}" }, werte)).toEqual(["zahlungslink", "kundennummer"]);
    // Eine E-Mail ohne Text geht nicht hinaus
    expect(fehlendeWerte({ subject: "Rechnung", body: "Hier: {zahlungslink}" }, werte)).toEqual(["zahlungslink"]);
  });
});
