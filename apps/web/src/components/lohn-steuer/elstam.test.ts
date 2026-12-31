import { describe, expect, it } from "vitest";
import { merkmaleLesen, merkmaleText, merkmalTexte } from "./elstam.ts";

const WERTE = {
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  freibetrag: 0,
  freibetragJahr: 0,
  hinzurechnung: 0,
  hinzurechnungJahr: 0,
};

describe("abgerufene Merkmale lesen", () => {
  it("liest Faktor, Kinderfreibeträge und Beträge und schreibt sie genauso zurück", () => {
    const t = { ...merkmalTexte(WERTE), steuerklasse: 4, faktor: "0,923", kinder: "1,5", konfession: "ev" as const };
    const { werte, fehler } = merkmaleLesen(t, false);
    expect(Object.values(fehler).filter(Boolean)).toEqual([]);
    expect(werte).toMatchObject({ faktor: 923, kinderfreibetraege: 1500, konfession: "ev" });
    expect(merkmalTexte(werte)).toEqual(t);
    expect(merkmaleText(werte)).toBe("Steuerklasse IV mit Faktor 0,923, 1,5 Kinderfreibeträge, evangelisch");
    expect(merkmaleText({ ...werte, kinderfreibetraege: 1000 })).toContain(", 1 Kinderfreibetrag,");
  });

  it("verlangt zum Freibetrag den Jahresbetrag und lehnt ihn neben einem Faktor ab", () => {
    expect(merkmaleLesen({ ...merkmalTexte(WERTE), freibetrag: "100,00" }, false).fehler.freibetragJahr).toContain("Jahresbetrag");
    const mitFaktor = merkmaleLesen({ ...merkmalTexte(WERTE), steuerklasse: 4, faktor: "0,9", freibetrag: "100", freibetragJahr: "1200" }, false);
    expect(mitFaktor.fehler.freibetrag).toContain("Faktor");
  });

  it("lässt Faktor und Kinderfreibeträge weg, wo es sie nicht gibt", () => {
    const { werte } = merkmaleLesen({ ...merkmalTexte(WERTE), steuerklasse: 6, faktor: "0,9", kinder: "1" }, false);
    expect(werte).toMatchObject({ faktor: 1000, kinderfreibetraege: 0 });
  });
});
