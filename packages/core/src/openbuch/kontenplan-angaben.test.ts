import { describe, expect, it } from "vitest";
import { hinzurechnungArt } from "../gewerbesteuer.ts";
import { heuteBebuchteKonten } from "../own-accounts.ts";
import { kontoAngaben } from "./kontenplan-angaben.ts";

describe("kontoAngaben", () => {
  it("nennt Zweck, Steuer und Kategorie in beiden Kontenrahmen gleich", () => {
    for (const [skr03, skr04] of [
      ["8400", "4400"],
      ["1576", "1406"],
      ["4920", "6805"],
      ["1400", "1200"],
      ["4124", "6024"],
      ["1810", "2150"],
    ] as const) {
      const [a, b] = [kontoAngaben("SKR03", skr03), kontoAngaben("SKR04", skr04)];
      expect({ ...a, klasse: "" }).toEqual({ ...b, klasse: "" });
    }
    expect(kontoAngaben("SKR03", "8400")).toMatchObject({ art: "ertrag", steuer: "19 %", kategorie: null });
    expect(kontoAngaben("SKR04", "6805")).toMatchObject({ art: "aufwand", kategorie: "Telefon", steuer: "wie der Beleg" });
  });

  it("lässt ein eigenes Konto von seiner Elternkategorie erben", () => {
    expect(kontoAngaben("SKR03", "4921", "telefon")).toMatchObject({ kategorie: "Telefon", wofuer: "Eigenes Konto, zählt wie 4920 Telefon" });
  });

  it("nennt bei einem früheren Konto das heutige", () => {
    expect(kontoAngaben("SKR03", "8195").wofuer).toBe("Früheres Konto bis 2024, heute 8192");
  });

  it("kennt den Zweck aller Konten, auf die OpenBuch bucht", () => {
    const allgemein = new Set(["Erträge", "Aufwendungen", "Bestand in der Bilanz"]);
    for (const kr of ["SKR03", "SKR04"] as const) {
      // 1900 ist der Steuersatz als Schlüssel; Konten nur für die Hinzurechnung der Gewerbesteuer bebucht allein die Kanzlei
      const konten = [...heuteBebuchteKonten(kr)].filter((k) => k !== "1900" && hinzurechnungArt(kr, k) === undefined);
      const ohne = konten.filter((k) => allgemein.has(kontoAngaben(kr, k).wofuer));
      expect(ohne).toEqual([]);
    }
  });
});
