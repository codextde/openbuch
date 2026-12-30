import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { anhangProblem } from "./anhang-pruefen.ts";

const text = (inhalt: string) => new TextEncoder().encode(inhalt);
const mappe = (mehr: Record<string, Uint8Array> = {}) =>
  zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "xl/workbook.xml": strToU8("<workbook/>"), ...mehr });
const opendocument = (typ: string, mehr: Record<string, Uint8Array> = {}) =>
  zipSync({ mimetype: [strToU8(`application/vnd.oasis.opendocument.${typ}`), { level: 0 }], "content.xml": strToU8("<office/>"), ...mehr });

describe("Anhänge prüfen", () => {
  it.each([
    ["nachweis.pdf", text("%PDF-1.4\n%%EOF")],
    ["foto.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    // Der Inhalt zählt, nicht die Endung
    ["foto.pdf", new Uint8Array([0xff, 0xd8, 0xff, 0xe0])],
    ["PKZ.csv", text("PKZ;Stunden\nMüller;7,5\n")],
    // Ausfuhr aus älteren Programmen in Windows-1252
    ["stunden.CSV", new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72, 0x3b, 0x37])],
    ["aufmass.xlsx", mappe()],
    ["aufmass.ods", opendocument("spreadsheet")],
  ])("%s geht", (filename, bytes) => {
    expect(anhangProblem({ filename, bytes })).toBeNull();
  });

  it.each([
    ["seite.csv", text("<html><script>1</script></html>")],
    ["programm.csv", new Uint8Array([0x4d, 0x5a, 0x90, 0x00])],
    ["notiz.txt", text("Nur Text")],
    ["archiv.xlsx", zipSync({ "daten.txt": strToU8("x") })],
    ["archiv.csv", zipSync({ "daten.txt": strToU8("x") })],
    ["brief.ods", opendocument("text")],
    ["bild.webp", text("RIFF0000WEBPVP8 ")],
  ])("%s geht nicht", (filename, bytes) => {
    expect(anhangProblem({ filename, bytes })).toBe(`${filename}: Als Anhang gehen nur PDF, Bilder (PNG, JPEG), CSV und Tabellen (.xlsx, .ods).`);
  });

  it.each([
    ["excel.xlsx", mappe({ "xl/vbaProject.bin": new Uint8Array([1]) })],
    ["excel4.xlsx", mappe({ "xl/macrosheets/sheet1.xml": strToU8("<macrosheet/>") })],
    ["basic.ods", opendocument("spreadsheet", { "Basic/Standard/Module1.xml": strToU8("<script:module/>") })],
    ["python.ods", opendocument("spreadsheet", { "Scripts/python/aufmass.py": strToU8("def start(): pass") })],
    ["abgeschnitten.ods", opendocument("spreadsheet").slice(0, 120)],
  ])("%s mit Makros geht nicht", (filename, bytes) => {
    expect(anhangProblem({ filename, bytes })).toBe(`${filename}: Die Tabelle enthält Makros oder ist beschädigt. Speichere sie ohne Makros oder als PDF.`);
  });

  it("stört sich nicht an Text, der so heißt", () => {
    expect(anhangProblem({ filename: "a.ods", bytes: opendocument("spreadsheet", { "styles.xml": strToU8("Basic/ und Scripts/") }) })).toBeNull();
  });

  it("nennt leere und zu große Dateien", () => {
    expect(anhangProblem({ filename: "leer.csv", bytes: new Uint8Array(0) })).toBe("leer.csv: Die Datei ist leer.");
    expect(anhangProblem({ filename: "gross.csv", bytes: new Uint8Array(20 * 1024 * 1024 + 1).fill(0x41) })).toBe("gross.csv: größer als 20 MB.");
  });
});
