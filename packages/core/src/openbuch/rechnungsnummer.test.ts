import { describe, expect, it } from "vitest";
import { gleicheRechnungsnummer, nummerImZweck, zweckNenntAndereNummer, zweckNenntNummer } from "./rechnungsnummer.ts";

describe("gleicheRechnungsnummer", () => {
  it.each([
    ["RE-2026-0077", "2026-0077"],
    ["RE-2026-0078", "Rechnung 2026-0078"],
    ["INV 2026/77", "2026-0077"],
    ["Rechnung Nr. R-77", "r 77"],
    ["RE-2026-0077", "0077"],
    ["2026-0077", "20260077"],
    ["RE20260077", "260077"],
    ["A-1", "a1"],
  ])("%s und %s sind dieselbe", (a, b) => {
    expect([gleicheRechnungsnummer(a, b), gleicheRechnungsnummer(b, a)]).toEqual([true, true]);
  });
  it.each([
    ["A-1", "A-2"],
    ["A-1", "A-11"],
    ["1", "11"],
    ["R-77", "R-78"],
    ["2026-0077", "2025-0077"],
    ["1/2026", "2/2026"],
    ["1001", "21002"],
    ["", ""],
    ["", "R-77"],
    ["Rechnung", "Rechnung"],
  ])("%s und %s sind verschieden", (a, b) => {
    expect([gleicheRechnungsnummer(a, b), gleicheRechnungsnummer(b, a)]).toEqual([false, false]);
  });
});

describe("Nummer im Verwendungszweck", () => {
  it.each([
    ["R-77", "R-77"],
    ["Rechnung 2026-0077 vom 10.09.2026", "RE-2026-0077"],
    ["RE-2026- 0077 Danke", "2026-0077"],
    ["Rechnung 77", "RE-2026-0077"],
    ["Kd 8812 RE 20260077", "2026-0077"],
    ["Rechnung A-1", "A-1"],
    ["R-77 abzgl. Gutschrift G-5", "R-77"],
    ["Miete 10/2026", "10/2026"],
  ])("„%s“ nennt %s", (zweck, nummer) => {
    expect(zweckNenntNummer(zweck, nummer)).toBe(true);
    expect(zweckNenntAndereNummer(zweck, nummer)).toBe(false);
  });
  it.each([
    ["R-78", "R-77"],
    ["Rechnung 2026-0078", "RE-2026-0077"],
    ["2026-0078", "2026-0077"],
    ["A 2", "A-1"],
    ["Rechnung 4712", "4711"],
  ])("„%s“ nennt eine andere als %s", (zweck, nummer) => {
    expect(zweckNenntNummer(zweck, nummer)).toBe(false);
    expect(zweckNenntAndereNummer(zweck, nummer)).toBe(true);
  });
  it.each([
    ["Miete 2026", "2026"],
    ["Rate 1", "2026-1"],
    ["Bürobedarf", "R-77"],
    ["vom 14.09.2026", "2026-0914"],
    ["Kundennummer 8812", "4711"],
    ["Danke", ""],
  ])("„%s“ sagt zu „%s“ nichts", (zweck, nummer) => {
    expect([zweckNenntNummer(zweck, nummer), zweckNenntAndereNummer(zweck, nummer)]).toEqual([false, false]);
  });
  it("liest eine eingetragene Nummer aus dem Zweck, aber keinen freien Text und kein Datum", () => {
    const zwecke = ["R-77", "Rechnung 4711", "Rechnung Nr. 2026-0001", "Bürobedarf", "Rechnung vom 10.09.2026", "Stuhl 3", ""];
    expect(zwecke.map(nummerImZweck)).toEqual(["R-77", "4711", "2026-0001", null, null, null, null]);
  });
});
