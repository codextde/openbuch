import { describe, expect, it } from "vitest";
import { gefilterteZeilen, type Kassenzeile, OHNE_FILTER } from "./-kasse-filter.ts";

/** Alle Daten sind erfunden. */
const zeile = (number: number, angaben: Partial<Kassenzeile>): Kassenzeile =>
  ({
    id: `z${number}`,
    number,
    amount: 1_000,
    kind: "einlage",
    text: "",
    files: [],
    sourceDocumentId: null,
    invoiceId: null,
    invoiceNumber: null,
    documentNumber: null,
    partnerName: null,
    reversesId: null,
    reversed: false,
    ...angaben,
  }) as Kassenzeile;

const zeilen = [
  zeile(1, { text: "Wechselgeld", reversed: true }),
  zeile(2, { text: "Storno Nr. 1: Wechselgeld", amount: -1_000, reversesId: "z1" }),
  zeile(3, { text: "Brötchen", kind: "beleg", amount: -1_250, sourceDocumentId: "b" }),
  zeile(4, { text: "Rückgabe Müller", kind: "rechnung", amount: -4_900, invoiceId: "r", invoiceNumber: "2026-007" }),
  zeile(5, { text: "Marktstand", kind: "einnahme", amount: 12_500 }),
];
const nummern = (filter: Partial<typeof OHNE_FILTER>) => gefilterteZeilen(zeilen, { ...OHNE_FILTER, ...filter }, "einzelunternehmen").map((z) => z.number);

describe("Kassenbuch filtern", () => {
  it("sucht in Text, Nummer, Art und Betrag", () => {
    expect(nummern({})).toEqual([1, 2, 3, 4, 5]);
    expect(nummern({ suche: "brotchen" })).toEqual([3]);
    expect(nummern({ suche: "12,50" })).toEqual([3]);
    expect(nummern({ suche: "2026-007" })).toEqual([4]);
    expect(nummern({ suche: "barerstattung" })).toEqual([4]);
  });

  it("grenzt nach Richtung, Nachweis, Art und Storno ein", () => {
    expect(nummern({ richtung: "ausgaben" })).toEqual([2, 3, 4]);
    expect(nummern({ nachweis: "ohne" })).toEqual([1, 2, 5]);
    expect(nummern({ art: "Einlage" })).toEqual([1, 2]);
    expect(nummern({ storniertes: false })).toEqual([3, 4, 5]);
  });
});
