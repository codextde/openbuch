import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type DatevBelegsatz, datevBelegsatzXml, datevDocumentXml, datevPakete, datevText } from "./datev-belege.ts";

const GUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const ablage = ["OpenBuch", "Belege", "2026/03"] as const;

const satz: DatevBelegsatz = {
  richtung: "eingang",
  datum: "2026-03-04",
  nummer: "R-2026-17",
  leistungsdatum: "2026-02-28",
  faellig: "2026-03-18",
  bezahltAm: null,
  partner: { name: "Bäckerei „Müller“ & Söhne", ort: "Łódź", kundennummer: "K 12", ustId: "DE 123 456 789", personenkonto: "70001" },
  zeilen: [
    { betrag: 11900, konto: "0420", steuersatz: 1900, buchungstext: "Regal", kost1: "10" },
    { betrag: 10700, konto: "4930", steuersatz: 700, buchungstext: "Fachbuch – Band 2", hinweis: "davon 20 % privat" },
    { betrag: 0, konto: "4930", steuersatz: 0, buchungstext: "ohne Betrag" },
  ],
};

/** Mit DATEV_XSD (Ordner mit den Schemas von developer.datev.de) prüft xmllint gegen DATEV; die Schemas liegen nicht im Repository */
const xsd = process.env.DATEV_XSD;
function pruefen(xml: string, schema: string) {
  if (!xsd || !existsSync(join(xsd, schema))) return;
  const datei = join(tmpdir(), `${schema}.${Math.random().toString(36).slice(2)}.xml`);
  writeFileSync(datei, xml);
  execFileSync("xmllint", ["--noout", "--schema", join(xsd, schema), datei], { stdio: "pipe" });
}

describe("datevDocumentXml", () => {
  it("verweist auf Belegsatz und Bild, mit GUID und Ablage", () => {
    const xml = datevDocumentXml(
      [
        { guid: GUID, richtung: "eingang", dateien: ["a.pdf"], ablage, belegsatz: { datei: "a.xml", monat: "2026-03" }, archiv: false },
        { guid: GUID.replace("3f", "4f"), richtung: "ausgang", dateien: ["b.pdf", "b-xrechnung.xml"], notiz: "R&D", ablage, archiv: true },
        { guid: GUID.replace("3f", "5f"), richtung: null, dateien: ["c.jpg"], ablage, archiv: false },
      ],
      { erzeugt: new Date("2026-03-31T22:30:00Z"), beschreibung: "Belege März 2026" },
    );
    expect(xml).toContain("<date>2026-04-01T00:30:00</date>");
    expect(xml).toContain(
      `<document guid="${GUID.toUpperCase()}" type="1"><extension xsi:type="accountsPayableLedger" datafile="a.xml"><property value="2026-03" key="1"/><property value="Eingangsrechnungen" key="3"/></extension><extension xsi:type="File" name="a.pdf"/><repository>`,
    );
    // Schon im Buchungsstapel gebucht: Ablage statt Posteingang, sonst schlüge DATEV die Buchung ein zweites Mal vor
    expect(xml).toMatch(/type="2" processID="2"><keywords>R&amp;D<\/keywords>/);
    expect(xml).toMatch(/processID="1"><extension xsi:type="File" name="c.jpg"\/><\/document>/);
    pruefen(xml, "Document_v060.xsd");
  });
});

describe("datevBelegsatzXml", () => {
  it("schreibt je Satz und Konto eine Zeile in der Reihenfolge des Schemas", () => {
    const xml = datevBelegsatzXml(satz)!;
    expect(xml).toContain('consolidatedAmount="226.00" consolidatedDate="2026-03-04" consolidatedInvoiceId="R-2026-17"');
    expect(xml.match(/<accountsPayableLedger>/g)).toHaveLength(2);
    expect(xml).toContain("<amount>119.00</amount><accountNo>420</accountNo><costCategoryId>10</costCategoryId><tax>19.00</tax>");
    expect(xml).toContain("<bookingText>Fachbuch - Band 2</bookingText>");
    expect(xml).toContain("<supplierName>Bäckerei &apos;Müller&apos; &amp; Söhne</supplierName><supplierCity>Lódz</supplierCity>");
    pruefen(xml, "Belegverwaltung_online_ledger_import_v060.xsd");
  });

  it("schreibt eine Gutschrift negativ und eine Ausgangsrechnung mit dem Kunden", () => {
    const xml = datevBelegsatzXml({ ...satz, richtung: "ausgang", zeilen: [{ betrag: -5, konto: null, steuersatz: null, buchungstext: "Korrektur" }] })!;
    expect(xml).toContain("<amount>-0.05</amount><currencyCode>");
    expect(xml).toContain("<customerName>");
    pruefen(xml, "Belegverwaltung_online_ledger_import_v060.xsd");
  });

  it("entfällt ohne Betrag", () => {
    expect(datevBelegsatzXml({ ...satz, zeilen: [{ ...satz.zeilen[0]!, betrag: 0 }] })).toBeNull();
  });
});

describe("datevText", () => {
  it("lässt nur Zeichen der Schnittstelle durch", () => {
    expect(datevText("  Straße\n„Ü“ … 5 € 😀 ščř ", 60)).toBe("Straße 'Ü' ... 5 € ? scr");
    expect(datevText("abcdef", 3)).toBe("abc");
  });
});

describe("datevPakete", () => {
  it("teilt nach Größe und Anzahl, ohne einen Beleg zu verlieren", () => {
    expect(datevPakete([40, 50, 30, 200, 10], 100)).toEqual([
      { von: 0, bis: 2, bytes: 90 },
      { von: 2, bis: 3, bytes: 30 },
      { von: 3, bis: 4, bytes: 200 },
      { von: 4, bis: 5, bytes: 10 },
    ]);
    expect(datevPakete([1, 1, 1], 100, 2)).toEqual([
      { von: 0, bis: 2, bytes: 2 },
      { von: 2, bis: 3, bytes: 1 },
    ]);
    expect(datevPakete([], 100)).toEqual([]);
  });
});
