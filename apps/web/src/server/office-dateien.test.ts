import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { UserError } from "./errors.ts";
import { officeDatei, unterlagePruefen } from "./office-dateien.ts";

const zip = (...namen: string[]) => zipSync(Object.fromEntries(namen.map((name) => [name, new TextEncoder().encode("x")])));
const DOCX = zip("[Content_Types].xml", "_rels/.rels", "word/document.xml");
/** Kopf des älteren Formats und die Namen seiner Ströme in UTF-16 */
const ole = (...stroeme: string[]) =>
  new Uint8Array(Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), ...stroeme.map((name) => Buffer.from(name, "utf16le"))]));
const pruefen = (bytes: Uint8Array, filename: string) => unterlagePruefen({ bytes, filename }, (meldung) => new UserError(meldung));

describe("Word, Excel und PowerPoint als Unterlage", () => {
  it("erkennt sie am Inhalt, auch die älteren Formate", () => {
    expect(officeDatei(DOCX)?.endung).toBe("docx");
    expect(officeDatei(zip("[Content_Types].xml", "xl/workbook.xml"))?.endung).toBe("xlsx");
    expect(officeDatei(zip("[Content_Types].xml", "ppt/presentation.xml"))?.endung).toBe("pptx");
    expect(officeDatei(ole("WordDocument"))?.endung).toBe("doc");
    expect(officeDatei(ole("Workbook"))?.endung).toBe("xls");
    expect(pruefen(DOCX, "C:\\Eigene Dateien\\Vertrag.docx")).toMatchObject({
      filename: "Vertrag.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  });

  it("nimmt Richtungs- und Steuerzeichen aus dem Namen, wie bei PDF und Bild", () => {
    expect(pruefen(DOCX, "Vertrag\u202Ecod.\u0007docx").filename).toBe("Vertragcod.docx");
  });

  it("nimmt kein anderes ZIP, keine Makros und keine falsche Endung", () => {
    expect(() => pruefen(zip("word/document.xml"), "a.docx")).toThrow(/^a\.docx: Als Unterlage sind PDF, .*Word/);
    expect(() => pruefen(new TextEncoder().encode("MZ"), "a.exe")).toThrow(/Als Unterlage sind PDF/);
    expect(() => pruefen(zip("[Content_Types].xml", "word/document.xml", "word/vbaProject.bin"), "a.docx")).toThrow(/enthält Makros/);
    expect(() => pruefen(ole("Workbook", "_VBA_PROJECT"), "a.xls")).toThrow(/enthält Makros/);
    expect(() => pruefen(DOCX, "rechnung.pdf")).toThrow(/eine \.docx-Datei/);
  });

  it("scheitert nicht an einem abgeschnittenen oder gebauten Verzeichnis", () => {
    for (const laenge of [4, 30, DOCX.length - 30, DOCX.length - 4]) expect(officeDatei(DOCX.subarray(0, laenge))).toBeNull();
    const verbogen = DOCX.slice();
    // Beginn des Verzeichnisses weit hinter dem Ende der Datei
    verbogen.fill(0xff, verbogen.length - 6, verbogen.length - 2);
    expect(officeDatei(verbogen)).toBeNull();
  });
});
