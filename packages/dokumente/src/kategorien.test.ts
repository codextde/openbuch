import { EXPENSE_CATEGORIES, kategorieZeilen } from "@haben/core";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildKategorienPdf, kategorienPdfData } from "./kategorien.ts";
import { lesbar } from "./test-pdf.ts";

const zeilen = kategorieZeilen(
  () => 0,
  (key) => (key.startsWith("kfz") ? "Fahrzeug" : "Büro und Betrieb"),
  { heizung: "Zeile 41", kfzKosten: "Zeile 69" },
);
const liste = { firma: "Tischlerei Beispiel", kontenrahmen: "SKR04", stand: "2026-06-10", zeilen } as const;

describe("Liste der Kategorien als PDF", () => {
  it("nennt das Konto des eigenen Kontenrahmens zuerst, nach Gruppen", () => {
    const data = kategorienPdfData(liste);
    expect(data.spalten.slice(0, 3)).toEqual(["Kategorie", "SKR04", "SKR03"]);
    expect(data.gruppen.map((g) => g.titel).sort()).toEqual(["Büro und Betrieb", "Fahrzeug"]);
    const heizung = data.gruppen.flatMap((g) => g.zeilen).find((z) => z.label === EXPENSE_CATEGORIES.heizung.label);
    expect(heizung).toMatchObject({ konto: "6320", andererKonto: "4230", euer: "Zeile 41" });
  });

  it("enthält jede Kategorie und druckt auf A4 quer", async () => {
    expect(
      kategorienPdfData(liste)
        .gruppen.flatMap((g) => g.zeilen)
        .map((z) => z.label)
        .sort(),
    ).toEqual(
      Object.values(EXPENSE_CATEGORIES)
        .map((k) => k.label)
        .sort(),
    );
    const pdf = await buildKategorienPdf(liste);
    const seiten = (await PDFDocument.load(pdf)).getPages();
    expect(seiten.length).toBeGreaterThan(1);
    for (const seite of seiten) expect(seite.getWidth()).toBeGreaterThan(seite.getHeight());
    expect((await lesbar(pdf)).h1).toEqual([expect.stringMatching(/^Kategorien und Konten\s+Tischlerei Beispiel$/)]);
  });
});
