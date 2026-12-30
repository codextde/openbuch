import { describe, expect, it } from "vitest";
import { KARTEN_AB_WERK, type Karte, kartenLesen, kartenReihen, karteVerschieben } from "./uebersicht-karten.ts";

const ids = (karten: readonly Karte[]) => karten.map((karte) => karte.id);

describe("Karten der Übersicht (#4067)", () => {
  it("ohne gespeicherte Wahl gilt die Reihenfolge ab Werk, alle sichtbar", () => {
    expect(kartenLesen(null)).toEqual(KARTEN_AB_WERK);
    expect(ids(KARTEN_AB_WERK)).toEqual(["geschaeftsentwicklung", "kennzahlen", "aufgaben", "konten", "arbeit", "voranmeldungen", "rechnungen"]);
    expect(KARTEN_AB_WERK.every((karte) => karte.sichtbar)).toBe(true);
  });

  it("behält gespeicherte Reihenfolge, Ausgeblendetes und die Ansicht der Geschäftsentwicklung", () => {
    const wahl: Karte[] = [
      { id: "arbeit", sichtbar: true },
      { id: "geschaeftsentwicklung", sichtbar: true, ansicht: "beleg-netto" },
      { id: "konten", sichtbar: false },
      { id: "rechnungen", sichtbar: true },
      { id: "voranmeldungen", sichtbar: false },
      { id: "kennzahlen", sichtbar: true },
      { id: "aufgaben", sichtbar: true },
    ];
    expect(kartenLesen(wahl)).toEqual(wahl);
  });

  it.each([
    {
      neu: "mitten drin",
      gespeichert: ["rechnungen", "arbeit", "geschaeftsentwicklung", "konten", "kennzahlen", "aufgaben"],
      danach: ["rechnungen", "arbeit", "voranmeldungen", "geschaeftsentwicklung", "konten", "kennzahlen", "aufgaben"],
    },
    {
      neu: "ganz vorn",
      gespeichert: ["rechnungen", "voranmeldungen", "kennzahlen", "aufgaben", "konten", "arbeit"],
      danach: ["geschaeftsentwicklung", "rechnungen", "voranmeldungen", "kennzahlen", "aufgaben", "konten", "arbeit"],
    },
    {
      neu: "ganz hinten",
      gespeichert: ["geschaeftsentwicklung", "kennzahlen", "aufgaben", "konten", "arbeit", "voranmeldungen"],
      danach: ["geschaeftsentwicklung", "kennzahlen", "aufgaben", "konten", "arbeit", "voranmeldungen", "rechnungen"],
    },
  ])("eine Karte aus einem Update steht sichtbar hinter der, die ab Werk vor ihr steht ($neu)", ({ gespeichert, danach }) => {
    const karten = kartenLesen(gespeichert.map((id) => ({ id, sichtbar: false })));
    expect(ids(karten)).toEqual(danach);
    expect(karten.filter((karte) => karte.sichtbar)).toHaveLength(1);
  });

  it("nimmt mehrere neue Karten in eine alte Wahl auf", () => {
    const alt = ["rechnungen", "kennzahlen", "voranmeldungen"].map((id) => ({ id, sichtbar: true }));
    expect(ids(kartenLesen(alt))).toEqual(["geschaeftsentwicklung", "rechnungen", "kennzahlen", "aufgaben", "konten", "arbeit", "voranmeldungen"]);
  });

  it("vergisst Karten, die es nicht mehr gibt", () => {
    const karten = kartenLesen([{ id: "wetter", sichtbar: true }, ...KARTEN_AB_WERK]);
    expect(ids(karten)).toEqual(ids(KARTEN_AB_WERK));
  });

  it("schiebt eine Karte um einen Platz, am Rand bleibt alles stehen", () => {
    const wahl = kartenLesen(KARTEN_AB_WERK);
    expect(ids(karteVerschieben(wahl, "rechnungen", -1)).slice(-2)).toEqual(["rechnungen", "voranmeldungen"]);
    expect(ids(karteVerschieben(wahl, "geschaeftsentwicklung", 1)).slice(0, 2)).toEqual(["kennzahlen", "geschaeftsentwicklung"]);
    expect(karteVerschieben(wahl, "geschaeftsentwicklung", -1)).toEqual(KARTEN_AB_WERK);
    expect(karteVerschieben(wahl, "rechnungen", 1)).toEqual(KARTEN_AB_WERK);
  });

  it("stellt nur Listen nebeneinander, die aufeinander folgen", () => {
    expect(kartenReihen(["kennzahlen", "voranmeldungen", "rechnungen"])).toEqual([["kennzahlen"], ["voranmeldungen", "rechnungen"]]);
    expect(kartenReihen(["rechnungen", "kennzahlen", "voranmeldungen"])).toEqual([["rechnungen"], ["kennzahlen"], ["voranmeldungen"]]);
    expect(kartenReihen([])).toEqual([]);
  });
});
