import { describe, expect, it } from "vitest";
import { betragImText, ibansImText, tageImText, tagImText, ustIdImText } from "./wortwert.ts";

describe("Tag im eingerahmten Text", () => {
  it.each([
    ["Rechnungsdatum: 14.12.2026", "2026-12-14"],
    ["14. 12. 2026", "2026-12-14"],
    ["1.2.26", "2026-02-01"],
    ["Kiel, den 14. Dezember 2026", "2026-12-14"],
    ["3. März 2026", "2026-03-03"],
    ["14. Dez. 2026", "2026-12-14"],
    ["Dec 14, 2026", "2026-12-14"],
    ["14 October 2026", "2026-10-14"],
    ["2026-12-14", "2026-12-14"],
    ["31/12/2026", "2026-12-31"],
    ["12/31/2026", "2026-12-31"],
  ])("%s", (text, iso) => expect(tagImText(text)).toBe(iso));

  it.each(["31.02.2026", "RE-2026-0815", "05/06/2026", "24103 Kiel", "14. Verkauf 2026", "Rechnung"])("%s ist keiner", (text) =>
    expect(tagImText(text)).toBeNull(),
  );

  it("mehrere Tage in ihrer Reihenfolge; als ein Tag gelten sie nicht", () => {
    expect(tageImText("01.12.2026 – 10.12.2026")).toEqual(["2026-12-01", "2026-12-10"]);
    expect(tagImText("01.12.2026 – 10.12.2026")).toBeNull();
    expect(tagImText("14.12.2026 / 14. Dezember 2026")).toBe("2026-12-14");
  });
});

describe("Betrag im eingerahmten Text", () => {
  it.each([
    ["Gesamtbetrag 1.601,15 €", "1.601,15"],
    ["EUR 85,50", "85,50"],
    ["Total $1,234.56", "1234,56"],
    ["Summe -12,50", "-12,50"],
    ["Gutschrift 12,50-", "-12,50"],
    // Menge und Preis nebeneinander: Das Leerzeichen trennt keine Tausender
    ["3 420,00 €", "420,00"],
    ["USt. 19 % 255,65", "255,65"],
    ["85,50 € 85,50 €", "85,50"],
  ])("%s", (text, betrag) => expect(betragImText(text)).toBe(betrag));

  it.each(["420,00 € 1.260,00 €", "14.12.2026", "RE-2026-0815", "Netto", "1.234"])("%s nennt nicht genau einen", (text) =>
    expect(betragImText(text)).toBeNull(),
  );
});

describe("IBAN im Text", () => {
  it("auch in Vierergruppen und zwischen anderem Text", () => {
    expect(ibansImText("Förde Sparkasse IBAN: DE89 3704 0044 0532 0130 00 BIC: NOLADE21KIE")).toEqual(["DE89370400440532013000"]);
    expect(ibansImText("NL91ABNA0417164300")).toEqual(["NL91ABNA0417164300"]);
  });

  it("berichtigt, was die Texterkennung in Ziffern verwechselt, nur mit passender Prüfziffer", () => {
    expect(ibansImText("DE89 37O4 0044 0532 O13O 00")).toEqual(["DE89370400440532013000"]);
    expect(ibansImText("DE89 3704 0044 0532 0130 01")).toEqual([]);
    expect(ibansImText("DE89 3704 0044 0532")).toEqual([]);
  });
});

describe("USt-IdNr. im Text", () => {
  it.each([
    ["USt-IdNr.: DE136695976", "DE136695976"],
    ["USt-IdNr. DE 136 695 976", "DE136695976"],
    ["VAT ATU12345678", "ATU12345678"],
  ])("%s", (text, ustId) => expect(ustIdImText(text)).toBe(ustId));

  it.each(["RE2026081", "DE13669597", "DE136695976 DE111111125", "Steuernummer 20/123/45678"])("%s nennt nicht genau eine", (text) =>
    expect(ustIdImText(text)).toBeNull(),
  );
});
