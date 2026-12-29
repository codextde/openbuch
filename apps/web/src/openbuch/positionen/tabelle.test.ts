import type { PriceMode } from "@haben/core";
import { describe, expect, it } from "vitest";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { emptyLine, type LineState } from "../../lib/editor-lines.ts";
import { anstelleEinfuegen, darunterEinfuegen, positionAusZeile, stelleDarunter } from "./einfuegen.ts";
import { istTabelle, positionenAusTabelle, tabellenzellen } from "./tabelle.ts";

const EINHEITEN = ["Std.", "Stk.", "m"];
const artikel = { id: "a", number: "S-6", description: "Schraube M6", detail: "verzinkt", unit: "Stk.", unitPrice: 2, unitPriceExact: 185 } as ArticleOption;
const lesen = (text: string, articles: ArticleOption[] = [], mode: PriceMode | null = "netto") =>
  positionenAusTabelle(text, EINHEITEN, articles, { mode, taxRate: 1900 });

describe("Zellen einer kopierten Tabelle", () => {
  it("trennt an Tab und Umbruch und liest Anführungszeichen wie die Tabellenprogramme", () => {
    expect(tabellenzellen('A\t"zwei\nZeilen"\r\nB\t"5"" Rohr"\n')).toEqual([
      ["A", "zwei\nZeilen"],
      ["B", '5" Rohr'],
    ]);
  });

  it("behält eine leere erste Zelle und ein einzelnes Anführungszeichen", () => {
    expect(tabellenzellen('\tMontage\n5" Rohr\t3')).toEqual([
      ["", "Montage"],
      ['5" Rohr', "3"],
    ]);
  });

  it("ist erst mit mehreren Zeilen und Spalten eine Tabelle", () => {
    expect([istTabelle("Montage\nAnfahrt"), istTabelle("Montage\t2"), istTabelle("Montage\t2\nAnfahrt\t1")]).toEqual([false, false, true]);
  });
});

describe("Positionen aus einer Tabelle", () => {
  it("liest benannte Spalten in jeder Reihenfolge", () => {
    expect(lesen("Menge\tBezeichnung\tEinheit\tEinzelpreis\tUSt\tGesamt\n3\tMontage\tstd\t85,00 €\t19 %\t255,00 €")).toEqual([
      {
        itemNumber: "",
        description: "Montage",
        detail: "",
        quantity: "3",
        unit: "Std.",
        unitPrice: "85,00",
        taxRate: 1900,
        umgerechnetAus: null,
        article: null,
      },
    ]);
  });

  it("erkennt die Spalten ohne Kopfzeile am Inhalt und übergeht laufende Nummern", () => {
    expect(lesen("1\tKabel\tNYM 3x1,5\t25\tm\t0,8950\n2\tDose\ttief\t10\tStk.\t1,20").map(({ article: _a, umgerechnetAus: _u, ...zeile }) => zeile)).toEqual([
      { itemNumber: "", description: "Kabel", detail: "NYM 3x1,5", quantity: "25", unit: "m", unitPrice: "0,8950", taxRate: null },
      { itemNumber: "", description: "Dose", detail: "tief", quantity: "10", unit: "Stk.", unitPrice: "1,20", taxRate: null },
    ]);
  });

  it("hält eine einzelne Zahlenspalte mit Cent für den Preis, ohne für die Menge", () => {
    expect(lesen("Montage\t85,00\nAnfahrt\t35,00").map((z) => [z.quantity, z.unitPrice])).toEqual([
      ["", "85,00"],
      ["", "35,00"],
    ]);
    expect(lesen("Montage\t2\nAnfahrt\t1").map((z) => [z.quantity, z.unitPrice])).toEqual([
      ["2", ""],
      ["1", ""],
    ]);
  });

  it("rechnet Preise um, deren Spalte eine andere Preisart als der Beleg nennt", () => {
    const tabelle = (spalte: string) => `Bezeichnung\t${spalte}\tUSt\nMontage\t119,00\t19 %\nBuch\t10,70\t7 %\nAnfahrt\t11,90\t`;
    const preise = (spalte: string, mode: PriceMode | null) => lesen(tabelle(spalte), [], mode).map((zeile) => zeile.unitPrice);
    expect(preise("Bruttopreis", "netto")).toEqual(["100,00", "10,00", "10,00"]);
    expect(preise("Einzelpreis netto (€)", "brutto")).toEqual(["141,61", "11,45", "14,16"]);
    for (const [spalte, mode] of [
      ["Nettopreis", "netto"],
      ["Einzelpreis", "brutto"],
      ["Bruttopreis", null],
    ] as const)
      expect(preise(spalte, mode)).toEqual(["119,00", "10,70", "11,90"]);
    expect(lesen(tabelle("Bruttopreis"))[0]?.umgerechnetAus).toBe("brutto");
  });

  it("findet Artikel an Nummer oder Bezeichnung", () => {
    expect(lesen("S-6\t500\nMontage\t2", [artikel]).map((z) => [z.itemNumber, z.description, z.article?.id ?? null])).toEqual([
      ["S-6", "", "a"],
      ["", "Montage", null],
    ]);
    expect(lesen("Art.-Nr.\tBezeichnung\tMenge\nS-6\t\t500\n\tschraube m6\t2", [artikel]).map((z) => [z.quantity, z.article?.id])).toEqual([
      ["500", "a"],
      ["2", "a"],
    ]);
  });
});

const zeile = (key: number, kind: LineState["kind"] = null, description = "x"): LineState => ({ ...emptyLine("Std.", 1900), key, kind, description });

describe("Position darunter einfügen", () => {
  it("steht direkt darunter, im Angebot hinter den Alternativen der Hauptposition", () => {
    const lines = [zeile(1), zeile(2, "alternative"), zeile(3, "alternative"), zeile(4)];
    expect(stelleDarunter(lines, 1, false)).toBe(1);
    expect([1, 2, 3, 4, null].map((key) => stelleDarunter(lines, key, true))).toEqual([3, 3, 3, 4, 4]);
  });

  it("ersetzt mit einer Tabelle eine leere Position, eine angefangene bleibt", () => {
    const neu = [zeile(8), zeile(9)];
    expect(darunterEinfuegen([zeile(1), zeile(2, null, "")], neu, 2, false).map((l) => l.key)).toEqual([1, 2, 8, 9]);
    expect(anstelleEinfuegen([zeile(1), zeile(2, null, "")], neu, 2, false).map((l) => l.key)).toEqual([1, 8, 9]);
    expect(anstelleEinfuegen([zeile(1), zeile(2)], neu, 1, false).map((l) => l.key)).toEqual([1, 8, 9, 2]);
    expect(anstelleEinfuegen([zeile(1, null, "")], neu, null, false).map((l) => l.key)).toEqual([8, 9]);
  });

  it("nimmt den Artikel und lässt vorgehen, was die Tabelle nennt", () => {
    const [gelesen] = lesen("Art.-Nr.\tBezeichnung\tMenge\tPreis\nS-6\tSchraube lang\t500\t0,02", [artikel]);
    const mitArtikel = (line: LineState) => ({ ...line, description: "Schraube M6", detail: "verzinkt", unit: "Stk.", unitPrice: "0,0185" });
    expect(positionAusZeile(gelesen!, zeile(7, null, ""), mitArtikel)).toMatchObject({
      itemNumber: "S-6",
      description: "Schraube lang",
      detail: "verzinkt",
      quantity: "500",
      unit: "Stk.",
      unitPrice: "0,02",
    });
  });
});
