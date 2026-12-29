import { describe, expect, it } from "vitest";
import { aufFelder, blzAusIban, type DatevKontoumsatz, datevKontoumsaetze } from "./datev-bank-export.ts";

const IBAN = "DE89 3704 0044 0532 0130 00";
const umsatz = (u: Partial<DatevKontoumsatz>): DatevKontoumsatz => ({
  buchungsdatum: "2026-03-05",
  valuta: "2026-03-06",
  betrag: -2_005,
  waehrung: "EUR",
  partner: 'Müller "Holz" & Söhne Vertriebsgesellschaft mbH',
  partnerIban: "DE75512108001245126199",
  zweck: "Rechnung RE-2026-0012 vom 27.02.2026 Kundennummer 10283",
  buchungstext: "Lastschrift",
  ...u,
});
const zeilen = (iban: string, umsaetze: DatevKontoumsatz[]) => new TextDecoder("windows-1252").decode(datevKontoumsaetze(iban, umsaetze)!).split("\r\n");

describe("Kontoumsätze als ASCII-Weiterverarbeitungsdatei (DATEV Dok.-Nr. 9226961)", () => {
  it("schreibt 34 Felder je Umsatz in der Reihenfolge des Formats", () => {
    const [zeile, ende] = zeilen(IBAN, [umsatz({})]);
    expect(ende).toBe("");
    const felder = zeile!.split(";");
    expect(felder).toHaveLength(34);
    expect(felder.slice(0, 18)).toEqual([
      '"37040044"',
      '"DE89370400440532013000"',
      '""',
      "",
      "06.03.2026",
      "05.03.2026",
      "-20.05",
      "\"Müller 'Holz' & Söhne\"",
      '"Vertriebsgesellschaft mbH"',
      '"51210800"',
      '"DE75512108001245126199"',
      '"Rechnung RE-2026-0012 vom"',
      '"27.02.2026 Kundennummer"',
      '"10283"',
      '""',
      '""',
      '"EUR"',
      '"Lastschrift"',
    ]);
    // Felder D und N ohne Inhalt bleiben leer, A als ""
    expect(felder.slice(24, 30)).toEqual(["", '""', "", '""', "", '""']);
  });

  it("sortiert nach Buchungsdatum aufsteigend, der älteste Umsatz zuerst", () => {
    const daten = zeilen(IBAN, [umsatz({ buchungsdatum: "2026-03-09" }), umsatz({ buchungsdatum: "2026-01-31" }), umsatz({ buchungsdatum: "2026-02-10" })]);
    expect(daten.slice(0, 3).map((z) => z.split(";")[5])).toEqual(["31.01.2026", "10.02.2026", "09.03.2026"]);
  });

  it("Beträge mit zwei Nachkommastellen und Vorzeichen, Semikolon und Umbruch im Zweck bleiben in ihrem Feld", () => {
    const [a] = zeilen(IBAN, [umsatz({ betrag: 7, valuta: null, zweck: "a;b\nc", partnerIban: null })]);
    expect(a).toContain(";05.03.2026;0.07;");
    expect(a).toContain(';"";"";"a;b c";');
  });

  it("ein langer Verwendungszweck füllt höchstens 14 Felder zu 27 Zeichen und verliert dabei nichts vom Anfang", () => {
    const lang = Array.from({ length: 60 }, (_, i) => `Wort${i}`).join(" ");
    const felder = aufFelder(lang, 14);
    expect(felder).toHaveLength(14);
    expect(felder.every((f) => f.length <= 27)).toBe(true);
    expect(felder.join("")).toBe(lang.slice(0, 14 * 27));
    expect(aufFelder("", 2)).toEqual(["", ""]);
  });

  it("nimmt die Bankleitzahl aus deutschen und österreichischen IBANs, andere Konten gehen nicht", () => {
    expect([blzAusIban(IBAN), blzAusIban("AT611904300234573201"), blzAusIban("FR1420041010050500013M02606")]).toEqual(["37040044", "19043", null]);
    expect(datevKontoumsaetze("FR1420041010050500013M02606", [umsatz({})])).toBeNull();
  });
});
