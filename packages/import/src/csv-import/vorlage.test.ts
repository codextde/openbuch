import { describe, expect, it } from "vitest";
import { articleCandidates } from "./articles.ts";
import { assetCandidates } from "./assets.ts";
import { contactCandidates } from "./contacts.ts";
import { neueEinheiten } from "./einheiten.ts";
import { CSV_IMPORT_FIELDS, CSV_IMPORT_KINDS, type CsvImportKind } from "./index.ts";
import { type ColumnMapping, suggestMapping } from "./mapping.ts";
import { employeeCandidates } from "./mitarbeiter.ts";
import { type CsvTable, readCsvTable } from "./read.ts";
import { importVorlage } from "./vorlage.ts";

function gelesen(csv: string, kind: CsvImportKind): { table: CsvTable; mapping: ColumnMapping } {
  const read = readCsvTable(new TextEncoder().encode(csv), { encoding: "auto", delimiter: "auto" });
  if (!read.ok) throw new Error(read.error);
  return { table: read.table, mapping: suggestMapping(read.table.header, CSV_IMPORT_FIELDS[kind]) };
}

describe("Vorlage zum Ausfüllen", () => {
  it.each(CSV_IMPORT_KINDS)("%s: jede Spalte findet ihr Feld wieder, die leere Vorlage hat nur die Kopfzeile", (kind) => {
    const { table, mapping } = gelesen(importVorlage(kind, true), kind);
    expect(table.header).toHaveLength(CSV_IMPORT_FIELDS[kind].length);
    expect(Object.values(mapping).toSorted((a, b) => Number(a) - Number(b))).toEqual(table.header.map((_, i) => i));
    expect(CSV_IMPORT_FIELDS[kind].map((f) => table.header[mapping[f.key]!])).toEqual(CSV_IMPORT_FIELDS[kind].map((f) => f.label));
    expect(importVorlage(kind, false).trim().split("\r\n")).toHaveLength(1);
  });

  it("das Beispiel lässt sich ohne Fehler übernehmen", () => {
    const kontakte = gelesen(importVorlage("kontakte", true), "kontakte");
    const zeilen = contactCandidates(kontakte.table, kontakte.mapping);
    expect(zeilen.map((z) => [z.title, z.errors, z.personen.length])).toEqual([
      ["Bootsbau Elbe GmbH", [], 2],
      ["Dr. Emil Sommer", [], 0],
      ["Papierhaus Kern", [], 0],
    ]);
    const artikel = gelesen(importVorlage("artikel", true), "artikel");
    expect(articleCandidates(artikel.table, artikel.mapping).flatMap((z) => z.errors)).toEqual([]);
    const anlagen = gelesen(importVorlage("anlagen", true), "anlagen");
    expect(assetCandidates(anlagen.table, anlagen.mapping, "2026-01-01").flatMap((z) => z.errors)).toEqual([]);
    const mitarbeiter = gelesen(importVorlage("mitarbeiter", true), "mitarbeiter");
    expect(employeeCandidates(mitarbeiter.table, mitarbeiter.mapping).map((z) => [z.title, z.errors, z.value?.art])).toEqual([
      ["Nele Hansen", [], "beschaeftigt"],
      ["Aron Lind", [], "minijob"],
    ]);
  });
});

it("nennt Einheiten, die es noch nicht gibt, einmal in ihrer ersten Schreibweise", () => {
  const { table, mapping } = gelesen(
    "Bezeichnung;Einheit;Nettopreis;Steuersatz\na;Palette;1,00;19\nb;palette;1,00;19\nc;Stück;1,00;19\nd;UE;1,00;19\ne;Rolle;1,00;19\nf;;1,00;19\ng;=1+1;1,00;19\n",
    "artikel",
  );
  expect(neueEinheiten(table, mapping, ["UE"])).toEqual(["Palette", "Rolle"]);
});
