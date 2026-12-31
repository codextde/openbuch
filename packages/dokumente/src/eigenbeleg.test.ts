import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildEigenbelegPdf, type Eigenbeleg, eigenbelegPdfData } from "./eigenbeleg.ts";
import { lesbar } from "./test-pdf.ts";

/* Eigenbeleg zu einer Ausgabe ohne Beleg. Alle Daten sind erfunden. */

const beleg: Eigenbeleg = {
  firma: { name: "Nordlicht Software GmbH", strasse: "Beispielweg 12", plz: "12345", ort: "Musterstadt" },
  datum: "2026-03-12",
  betrag: 450,
  empfaenger: "Parkhaus Mitte",
  wofuer: "Parken beim Kundentermin",
  grund: "Automat druckt keinen Beleg",
  zahlung: "Girokonto, Abbuchung am 12.03.2026",
  erstelltAm: new Date("2026-03-14T09:05:07Z"),
  erstelltVon: "Erika Muster",
};

describe("Eigenbeleg für eine Ausgabe ohne Beleg", () => {
  it("nennt Datum, Betrag, Empfänger, Zweck und den Grund", () => {
    const data = eigenbelegPdfData(beleg);
    expect(Object.fromEntries(data.rows.map((r) => [r.label, r.value]))).toMatchObject({
      Datum: "12.03.2026",
      Betrag: "4,50\u00a0€",
      "Bezahlt an": "Parkhaus Mitte",
      Wofür: "Parken beim Kundentermin",
      "Warum ohne Beleg": "Automat druckt keinen Beleg",
    });
    // Mit Sekunden: Zwei Eigenbelege mit denselben Angaben sind sonst dieselbe Datei
    expect(data.created).toBe("Erstellt am 14.03.2026, 10:05:07 von Erika Muster");
  });

  it("ist ein lesbares Blatt mit Titel", async () => {
    const pdf = await buildEigenbelegPdf(beleg);
    expect(await lesbar(pdf)).toMatchObject({ h1: ["Eigenbeleg"], fenstertitel: true });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });
});
