import { type Kassenbon, kassenSteuerSummen, type Tagesabschluss } from "@haben/core";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { lesbar } from "../test-pdf.ts";
import { buildKassenbonPdf, buildTagesabschlussPdf, kassenbonPdfData } from "./kassenbon.ts";

/* Alle Daten sind erfunden. */

const positionen = [
  { text: "Roggenbrot", menge: 2000, einheit: "Stk", einzelpreis: 4_20, betrag: 8_40, steuer: "ermaessigt" },
  { text: "Ein Artikel mit einem ziemlich langen Namen, der umbricht", menge: 1000, einheit: "Stk", einzelpreis: 30, betrag: 30, steuer: "voll" },
] as const;

const bon: Kassenbon = {
  firma: { name: "Hofladen Muster", strasse: "Dorfstraße 1", plz: "12345", ort: "Musterstadt", steuernummer: "12/345/67890", ustId: "" },
  kasse: { name: "Tresen", seriennummer: "OB-7K2M9QX4", fusszeile: "Danke für deinen Einkauf 🎄" },
  art: "verkauf",
  abgebrochen: false,
  nummer: 17,
  zNummer: 3,
  beginn: "2027-01-04T09:30:12.000Z",
  ende: "2027-01-04T09:30:40.000Z",
  positionen,
  steuern: kassenSteuerSummen(positionen),
  summe: 8_70,
  zahlungen: [{ name: "Bar", betrag: 8_70 }],
  gegeben: 10_00,
  tse: {
    kasse: "OB-7K2M9QX4",
    vorgangsdaten: "Beleg^0.30_8.40_0.00_0.00_0.00^8.70:Bar",
    transaktion: 21,
    zaehler: 44,
    start: "2027-01-04T09:30:13.000Z",
    ende: "2027-01-04T09:30:41.000Z",
    algorithmus: "ecdsa-plain-SHA384",
    zeitformat: "unixTime",
    signatur: Buffer.alloc(96, 7).toString("base64"),
    schluessel: Buffer.alloc(97, 9).toString("base64"),
    seriennummer: "ab".repeat(32),
  },
  storniert: null,
  rechnung: null,
  test: false,
};

describe("Kassenbeleg als PDF", () => {
  it("ist eine Seite, 80 mm breit, mit dem Namen des Betriebs als Überschrift", async () => {
    for (const probe of [bon, { ...bon, test: true }, { ...bon, tse: null }]) {
      const pdf = await buildKassenbonPdf(probe);
      const dokument = await PDFDocument.load(pdf);
      expect(dokument.getPageCount()).toBe(1);
      expect(dokument.getPage(0).getWidth()).toBeCloseTo((80 / 25.4) * 72, 0);
      expect((await lesbar(pdf)).h1).toEqual([probe.test ? "TEST, kein Beleg" : "Hofladen Muster"]);
    }
  });

  it("trägt den QR-Code nur mit Signatur", () => {
    expect(kassenbonPdfData(bon).zeilen.filter((z) => z.art === "qr")).toHaveLength(1);
    expect(kassenbonPdfData({ ...bon, tse: null }).zeilen.some((z) => z.art === "qr")).toBe(false);
  });
});

it("Der Tagesabschluss als PDF ist eine Seite, so breit wie die Belege", async () => {
  const abschluss: Tagesabschluss = {
    firma: bon.firma,
    kasse: bon.kasse,
    zNummer: 3,
    tag: "2027-01-04",
    erstelltAm: "2027-01-04T18:02:11.000Z",
    belege: { erster: 17, letzter: 17 },
    umsatz: { steuern: bon.steuern, zahlungen: bon.zahlungen },
    bargeld: { anfang: 0, bewegungen: [{ name: "Umsatz bar", betrag: 8_70 }], gezaehlt: 8_70 },
    stornos: { anzahl: 0, betrag: 0 },
    abbrueche: 0,
    ohneSignatur: 0,
    tse: [bon.tse!.seriennummer],
    test: false,
  };
  for (const test of [false, true]) {
    const pdf = await buildTagesabschlussPdf({ ...abschluss, test });
    const dokument = await PDFDocument.load(pdf);
    expect([dokument.getPageCount(), dokument.getTitle()]).toEqual([1, "Tagesabschluss 3 Hofladen Muster"]);
    expect(dokument.getPage(0).getWidth()).toBeCloseTo((80 / 25.4) * 72, 0);
    expect((await lesbar(pdf)).h1).toEqual([test ? "TEST, kein Beleg" : "Tagesabschluss 3"]);
  }
});
