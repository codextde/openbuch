import { describe, expect, it } from "vitest";
import { TEST_BELEG } from "./bon.ts";
import { type Tagesabschluss, tagesabschlussZeilen } from "./tagesabschluss.ts";

/* Alle Daten sind erfunden. */

const muster = (aenderung: Partial<Tagesabschluss> = {}): Tagesabschluss => ({
  firma: { name: "Hofladen Muster", strasse: "Dorfstraße 1", plz: "12345", ort: "Musterstadt" },
  kasse: { name: "Tresen", seriennummer: "OB-7K2M9QX4" },
  zNummer: 3,
  tag: "2027-01-04",
  erstelltAm: "2027-01-04T18:02:11.000Z",
  belege: { erster: 17, letzter: 24 },
  umsatz: {
    steuern: [
      { steuer: "voll", brutto: 19_80, netto: 16_64, ust: 3_16 },
      { steuer: "ermaessigt", brutto: 8_40, netto: 7_85, ust: 55 },
    ],
    zahlungen: [
      { name: "Bar", betrag: 18_30 },
      { name: "Karte", betrag: 9_90 },
    ],
  },
  bargeld: {
    anfang: 100_00,
    bewegungen: [
      { name: "Umsatz bar", betrag: 18_30 },
      { name: "Geld zur Bank", betrag: -50_00 },
    ],
    gezaehlt: 68_00,
  },
  stornos: { anzahl: 1, betrag: -4_20 },
  abbrueche: 2,
  ohneSignatur: 1,
  tse: ["ab".repeat(32)],
  test: false,
  ...aenderung,
});

const texte = (a: Tagesabschluss) =>
  tagesabschlussZeilen(a)
    .flatMap((z) => (z.art === "text" ? [z.text] : z.art === "paar" ? [`${z.links} | ${z.rechts}`] : []))
    .map((text) => text.replaceAll("\u00a0", " "));

describe("Blatt zum Tagesabschluss", () => {
  it("nennt Kasse, Nummer, Tag, Belege, Umsätze, Bargeld mit Differenz, Stornos, fehlende Signaturen und die TSE", () => {
    expect(texte(muster())).toEqual([
      "Tagesabschluss 3",
      "Hofladen Muster",
      "Dorfstraße 1",
      "12345 Musterstadt",
      "Kassentag | 04.01.2027",
      "Abgeschlossen | 04.01.2027, 19:02:11",
      "Kasse | Tresen",
      "Belege | 17 bis 24",
      "Umsatz nach Steuersatz",
      "19 % | 19,80",
      "   netto 16,64, Umsatzsteuer | 3,16",
      "7 % | 8,40",
      "   netto 7,85, Umsatzsteuer | 0,55",
      "Umsatz nach Zahlart",
      "Bar | 18,30",
      "Karte | 9,90",
      "Umsatz | 28,20 €",
      "Bargeld",
      "Am Anfang | 100,00",
      "Umsatz bar | +18,30",
      "Geld zur Bank | -50,00",
      "Laut Kasse | 68,30",
      "Gezählt | 68,00",
      "Differenz | -0,30",
      "Stornos | 1, zusammen -4,20",
      "Abgebrochene Verkäufe | 2",
      "Belege ohne Signatur der TSE | 1",
      "Seriennummer der Kasse OB-7K2M9QX4",
      `Seriennummer der TSE ${"ab".repeat(32)}`,
    ]);
  });

  it("sagt ohne Zählen nichts über eine Differenz und weist ohne Steuer keine aus", () => {
    const zeilen = texte(
      muster({
        umsatz: { steuern: [{ steuer: "kleinunternehmer", brutto: 5_00, netto: 5_00, ust: 0 }], zahlungen: [{ name: "Bar", betrag: 5_00 }] },
        bargeld: { anfang: 0, bewegungen: [{ name: "Umsatz bar", betrag: 5_00 }], gezaehlt: null },
      }),
    );
    expect(zeilen).toContain("Gezählt | nicht gezählt");
    expect(zeilen).toContain("steuerfrei (§ 19 UStG) | 5,00");
    expect(zeilen.join()).not.toMatch(/Differenz|Umsatzsteuer/);
  });

  it("steht bei einer Testkasse oben und unten, dass es kein Beleg ist", () => {
    const zeilen = tagesabschlussZeilen(muster({ test: true }));
    expect([zeilen[0], zeilen.at(-1)]).toEqual(Array.from({ length: 2 }, () => ({ art: "text", text: TEST_BELEG, stil: "titel" })));
    expect(texte(muster())).not.toContain(TEST_BELEG);
  });
});
