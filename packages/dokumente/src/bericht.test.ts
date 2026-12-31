import type { Bericht } from "@haben/core";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { berichtPdfData, buildBerichtPdf } from "./bericht.ts";
import { lesbar } from "./test-pdf.ts";

const bericht = (quer: boolean): Bericht => ({
  titel: "Offene Posten der Kunden",
  firma: "Muster & Söhne #1",
  kopf: [["Stand", "31.12.2026"]],
  quer,
  hinweise: ["Beträge in Euro."],
  tabellen: [
    {
      titel: "Kunden",
      spalten: [{ titel: "Kunde" }, { titel: "Offen", rechts: true, breite: "9em" }],
      zeilen: [
        { zellen: ["Nordwerk *fein* 🚀", 119_000], art: "gruppe" },
        { zellen: ["RE-1", 119_000], art: "unter" },
        { zellen: ["Summe", 119_000], art: "summe" },
      ],
    },
    { spalten: [{ titel: "Lieferant" }], zeilen: [], leer: "Nichts offen." },
  ],
});

describe("Auswertung als PDF", () => {
  it("formatiert Beträge und Texte, eine leere Tabelle trägt ihren Satz", () => {
    const d = berichtPdfData(bericht(true), "2026-12-29");
    expect(d.docTitle).toBe("Offene Posten der Kunden Muster & Söhne #1");
    expect(d.kopf).toEqual([
      { label: "Firma", wert: "Muster & Söhne #1" },
      { label: "Stand", wert: "31.12.2026" },
    ]);
    expect(d.tabellen[0]!.zeilen[0]).toEqual({ art: "gruppe", zellen: ["Nordwerk *fein* □", "1.190,00"] });
    expect(d.tabellen[0]!.leer).toBeNull();
    expect(d.tabellen[1]!.leer).toBe("Nichts offen.");
  });

  it.each([true, false])("setzt ein lesbares PDF auf A4, quer: %s", async (quer) => {
    const pdf = await buildBerichtPdf(bericht(quer), "2026-12-29");
    const { width, height } = (await PDFDocument.load(pdf, { updateMetadata: false })).getPage(0).getSize();
    expect(width > height).toBe(quer);
    const { h1, fenstertitel } = await lesbar(pdf);
    expect(h1).toEqual(["Offene Posten der Kunden"]);
    expect(fenstertitel).toBe(true);
  });
});
