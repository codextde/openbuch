import { zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { leseStammdatendatei } from "./stammdatendatei.ts";
import { stammdatendateiXml } from "./stammdatendatei-testdatei.ts";

const bytes = (xml: string) => new TextEncoder().encode(xml);
const XML = stammdatendateiXml([
  {
    nummer: "10000001",
    name: "Muster &amp; Söhne BKK",
    zusatz: [
      ["2027-01-01", "2.9"],
      ["2025-01-01", "2.45"],
    ],
    umlagen: [
      [
        "2026-01-01",
        [
          ["70.00", "2.10"],
          ["50.00", "1.30"],
        ],
        "0.44",
      ],
      ["2025-01-01", [["70.00", "2.40"]], "0.40"],
    ],
  },
  {
    nummer: "10000002",
    name: "Alte BKK",
    ende: { bis: "2026-12-31", nachfolger: "10000001" },
    zusatz: [["2026-01-01", "3.00"]],
    umlagen: [["2026-01-01", [["60.00", "1.00"]], "0.20"]],
  },
  { nummer: "10000003", name: "Landwirtschaft", art: "20" },
]);

describe("Stammdatendatei der Sozialversicherung (§ 98a SGB IV, Spezifikation 3.4 der ITSG)", () => {
  it("führt Zusatzbeitrag und Umlagen je Beginn zusammen, aus ZIP und XML", () => {
    const erwartet = {
      stand: "2026-12-30",
      kassen: [
        {
          betriebsnummer: "10000001",
          name: "Muster & Söhne BKK",
          ende: null,
          saetze: [
            { gueltigAb: "2025-01-01", zusatzbeitrag: 245, u1Tarife: [{ erstattung: 7000, satz: 240 }], u1Allgemein: 7000, u2: 40 },
            {
              gueltigAb: "2026-01-01",
              zusatzbeitrag: 245,
              u1Tarife: [
                { erstattung: 7000, satz: 210 },
                { erstattung: 5000, satz: 130 },
              ],
              u1Allgemein: 7000,
              u2: 44,
            },
            expect.objectContaining({ gueltigAb: "2027-01-01", zusatzbeitrag: 290, u2: 44 }),
          ],
        },
        expect.objectContaining({ betriebsnummer: "10000002", ende: { bis: "2026-12-31", nachfolger: "10000001" } }),
      ],
    };
    expect(leseStammdatendatei(bytes(XML))).toEqual(erwartet);
    expect(leseStammdatendatei(zipSync({ "ESDD0-GES_V300_20261230.XML": bytes(XML) }))).toEqual(erwartet);
  });

  it("liest Umlaute in ISO-8859-1, wie die amtliche Datei, und in UTF-8 gleich", () => {
    const xml = stammdatendateiXml([
      { nummer: "10000001", name: "BKK Größe &amp; Übermut", zusatz: [["2026-01-01", "2.45"]], umlagen: [["2026-01-01", [], "0.44"]] },
    ]);
    const latin1 = Uint8Array.from(Buffer.from(xml.replace("UTF-8", "ISO-8859-1"), "latin1"));
    for (const datei of [latin1, zipSync({ "a.xml": latin1 }), bytes(xml), zipSync({ "a.xml": bytes(xml) })]) {
      expect(leseStammdatendatei(datei).kassen.map((k) => k.name)).toEqual(["BKK Größe & Übermut"]);
    }
  });

  it("lehnt andere Dateien und Versionen ab", () => {
    expect(() => leseStammdatendatei(bytes("<Beitragssatzdatei/>"))).toThrow("keine Stammdatendatei");
    expect(() => leseStammdatendatei(zipSync({ "liste.txt": bytes("x") }))).toThrow("keine XML-Datei");
    expect(() => leseStammdatendatei(bytes(stammdatendateiXml([{ nummer: "1", name: "x" }], "4.0.0")))).toThrow("Version 4.0.0");
    expect(() => leseStammdatendatei(bytes(XML.replace("<Stammdatendatei", '<!DOCTYPE x [<!ENTITY a "b">]><Stammdatendatei')))).toThrow(
      "keine Stammdatendatei",
    );
  });

  describe("Grenzen für hochgeladene Dateien; die amtliche hat 2,6 MB, 97.000 Tags, höchstens 83 Sätze je Kasse und 256 Zeichen je Zeile", () => {
    const kasse = (inhalt: string) => XML.replace("<Abrechnungsdaten>", `<Abrechnungsdaten>${inhalt}`);
    const zip = (xml: string) => zipSync({ "a.xml": bytes(xml) });
    const kibs = (zahl: number) => "<Kibs><Beitragssatz>1</Beitragssatz><Ag_Gueltig_Ab>2026-01-01</Ag_Gueltig_Ab></Kibs>".repeat(zahl);

    it("nimmt höchstens 10 MB, gepackt und ungepackt", () => {
      const gross = kasse(`<!--${"x\n".repeat(5.3 * 1024 * 1024)}-->`);
      for (const datei of [bytes(gross), zip(gross)]) expect(() => leseStammdatendatei(datei)).toThrow("zu groß");
    });

    it("nimmt höchstens 500.000 Tags und liest sie nicht erst", () => {
      const beginn = performance.now();
      expect(() => leseStammdatendatei(zip(kasse("<Ume/>".repeat(500_000))))).toThrow("zu viele Einträge");
      expect(performance.now() - beginn).toBeLessThan(2000);
    });

    it("nimmt je Kasse höchstens 500 Sätze, auch als Umlagen in einem Zeitraum", () => {
      expect(() => leseStammdatendatei(bytes(kasse(kibs(501))))).toThrow("zu viele Sätze");
      const umlagen = '<Umlage id="U1_1"><Erstattungssatz>70</Erstattungssatz><Umlagesatz>1</Umlagesatz></Umlage>'.repeat(501);
      expect(() => leseStammdatendatei(bytes(kasse(`<Ume gueltig_ab="2026-01-01">${umlagen}</Ume>`)))).toThrow("zu viele Sätze");
      expect(leseStammdatendatei(bytes(kasse(kibs(480)))).kassen).toHaveLength(2);
    });

    it("nimmt höchstens 10.000 Zeichen am Stück", () => {
      expect(() => leseStammdatendatei(bytes(XML.replace("Alte BKK", "x".repeat(10_001))))).toThrow("zu lange Angabe");
      expect(() => leseStammdatendatei(bytes(XML.replace('kassenart="15"', `kassenart="15" x="${"x".repeat(10_001)}"`)))).toThrow("zu lange Angabe");
    });

    it("bricht nach 10 Sekunden ab und packt nur die erste XML-Datei aus", () => {
      const uhr = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(10_001);
      expect(() => leseStammdatendatei(bytes(XML))).toThrow("dauert zu lange");
      uhr.mockRestore();
      const zwei = { "a.xml": bytes(XML), "b.xml": bytes(" ".repeat(11 * 1024 * 1024)) };
      expect(leseStammdatendatei(zipSync(zwei)).kassen).toHaveLength(2);
    });
  });
});
