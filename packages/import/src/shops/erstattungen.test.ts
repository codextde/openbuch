import { describe, expect, it } from "vitest";
import { erstattungenVereinen, neueErstattungen } from "./erstattungen.ts";
import type { ShopErstattung } from "./types.ts";

/* Dieselbe Erstattung unter anderem Namen, und verschiedene nebeneinander; Beträge in Cent */

const e = (id: string, brutto: number, unklar = false): ShopErstattung => ({
  id,
  datum: "2026-12-05",
  brutto,
  grund: "",
  teile: null,
  ...(unklar ? { unklar } : {}),
});
const kurz = (liste: readonly ShopErstattung[]) => liste.map(({ id, brutto, unklar }) => (unklar ? `${id}?${brutto}` : `${id}:${brutto}`));

describe("erstattungenVereinen", () => {
  it.each([
    ["nur Rückzahlungen", [e("77", 3000), e("78", 3000)], [], ["77:3000", "78:3000"]],
    ["nur Gutschriften", [], [e("101", 3000)], ["101:3000"]],
    ["derselbe Betrag", [e("77", 3000)], [e("101", 3000)], ["77:3000"]],
    ["eine Rückzahlung mehr", [e("77", 3000), e("78", 2000)], [e("101", 3000)], ["77:3000", "78:2000"]],
    ["eine Gutschrift mehr", [e("77", 3000)], [e("101", 3000), e("102", 500)], ["77:3000", "102:500"]],
    ["zwei Gutschriften in einer Rückzahlung", [e("77", 3000)], [e("101", 1000), e("102", 2000)], ["77:3000"]],
    ["verschiedene Beträge", [e("77", 2000)], [e("101", 3000)], ["77:2000", "101?3000"]],
    ["eine passt, der Rest nicht", [e("77", 3000), e("78", 2000)], [e("101", 3000), e("102", 700)], ["77:3000", "78:2000", "102?700"]],
  ])("%s", (_name, rueckzahlungen, gutschriften, erwartet) => {
    expect(kurz(erstattungenVereinen(rueckzahlungen, gutschriften))).toEqual(erwartet);
  });
});

describe("neueErstattungen", () => {
  it.each([
    ["beim ersten Mal alle", [], [e("77", 3000)], ["77:3000"], []],
    ["schon übernommen", [e("77", 3000)], [e("77", 3000)], [], []],
    ["Gutschrift wird Rückzahlung", [e("101", 3000)], [e("77", 3000)], [], []],
    ["Gutschrift wird Rückzahlung, dazu eine weitere", [e("101", 3000)], [e("77", 3000), e("78", 3000)], ["78:3000"], []],
    ["„erstattet“ wird Gutschrift über alles", [e("rest-t-1", 10_000)], [e("101", 10_000)], [], []],
    ["„erstattet“ wird zwei Rückzahlungen", [e("rest-t-1", 10_000)], [e("77", 6000), e("78", 4000)], [], []],
    ["„erstattet“ wird zum Teil genauer", [e("rest-t-1", 10_000)], [e("77", 6000), e("rest-t-1", 4000)], [], []],
    ["und wieder ungenauer", [e("77", 6000), e("rest-t-1", 4000)], [e("rest-t-1", 10_000)], [], []],
    ["Rückzahlung und unklare Gutschrift zugleich", [], [e("77", 2000), e("101", 3000, true)], ["77:2000"], ["101?3000"]],
    ["die unklare Gutschrift kommt dazu", [e("77", 2000)], [e("77", 2000), e("101", 3000, true)], [], ["101?3000"]],
    ["die Rückzahlung kommt zur Gutschrift dazu", [e("101", 3000)], [e("77", 2000), e("101", 3000, true)], [], ["77:2000"]],
    ["eine verschwindet, eine über einen anderen Betrag kommt", [e("101", 3000)], [e("77", 5000)], [], ["77:5000"]],
    ["eine verschwindet nur", [e("77", 3000)], [], [], []],
  ])("%s", (_name, bekannt, jetzt, neu, unklar) => {
    const ergebnis = neueErstattungen(bekannt, jetzt);
    expect(kurz(ergebnis.neu)).toEqual(neu);
    expect(kurz(ergebnis.unklar)).toEqual(unklar);
  });
});
