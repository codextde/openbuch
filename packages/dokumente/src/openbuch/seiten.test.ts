import { degrees, PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { dateienAnhaengen, seitenZusammenstellen } from "./seiten.ts";

/** PNG mit einem Pixel */
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

/** PDF, dessen Seiten sich an der Breite erkennen lassen */
async function pdf(breiten: number[], drehung = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const breite of breiten) doc.addPage([breite, 400]).setRotation(degrees(drehung));
  return doc.save();
}
const seitenVon = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((seite) => ({ breite: Math.round(seite.getWidth()), drehung: seite.getRotation().angle }));

describe("Seiten zusammenstellen", () => {
  it("mischt Seiten aus zwei PDFs, lässt welche weg und dreht", async () => {
    const quellen = [
      { bytes: await pdf([101, 102, 103]), art: "pdf" as const },
      { bytes: await pdf([201], 90), art: "pdf" as const },
    ];
    const ergebnis = await seitenZusammenstellen(quellen, [
      { quelle: 1, seite: 1, drehung: 0 },
      { quelle: 0, seite: 3, drehung: 90 },
      { quelle: 0, seite: 1, drehung: 0 },
    ]);
    expect(await seitenVon(ergebnis)).toEqual([
      { breite: 201, drehung: 90 },
      { breite: 103, drehung: 90 },
      { breite: 101, drehung: 0 },
    ]);
  });

  it("setzt die eigene Drehung auf die der Seite drauf", async () => {
    const ergebnis = await seitenZusammenstellen([{ bytes: await pdf([200], 270), art: "pdf" }], [{ quelle: 0, seite: 1, drehung: 180 }]);
    expect(await seitenVon(ergebnis)).toEqual([{ breite: 200, drehung: 90 }]);
  });

  it("legt ein Bild auf eine A4-Seite", async () => {
    const ergebnis = await seitenZusammenstellen([{ bytes: PNG, art: "png" }], [{ quelle: 0, seite: 1, drehung: 0 }]);
    expect(await seitenVon(ergebnis)).toEqual([{ breite: 595, drehung: 0 }]);
  });

  it("lehnt ein leeres Ergebnis, fremde Seiten und kaputte Dateien ab", async () => {
    const quelle = { bytes: await pdf([100]), art: "pdf" as const };
    await expect(seitenZusammenstellen([quelle], [])).rejects.toThrow("keine Seite");
    await expect(seitenZusammenstellen([quelle], [{ quelle: 0, seite: 2, drehung: 0 }])).rejects.toThrow("keine Seite 2");
    await expect(seitenZusammenstellen([quelle], [{ quelle: 1, seite: 1, drehung: 0 }])).rejects.toThrow("keiner Datei");
    await expect(seitenZusammenstellen([{ ...quelle, bytes: new Uint8Array([1, 2, 3]) }], [{ quelle: 0, seite: 1, drehung: 0 }])).rejects.toThrow("beschädigt");
  });
});

describe("Dateien hinter ein PDF hängen", () => {
  it("lässt die Seiten des Belegs vorn und hängt alle Seiten der Dateien in ihrer Reihenfolge an", async () => {
    const haupt = await pdf([500, 501]);
    const ergebnis = await dateienAnhaengen(haupt, [
      { bytes: await pdf([101, 102]), art: "pdf" },
      { bytes: PNG, art: "png" },
    ]);
    expect((await seitenVon(ergebnis)).map((seite) => seite.breite)).toEqual([500, 501, 101, 102, 595]);
    expect(await seitenVon(haupt)).toHaveLength(2);
  });

  it("nennt eine kaputte Datei", async () => {
    await expect(dateienAnhaengen(await pdf([500]), [{ bytes: new Uint8Array([1]), art: "pdf" }])).rejects.toThrow("beschädigt");
  });
});
