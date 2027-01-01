import { describe, expect, it } from "vitest";
import { artikelZuCode, gegebenVorschlaege, leseEingabe, sucheArtikel } from "./eingabe.ts";

const artikel = [
  { id: "1", nummer: "100", gtin: "4006381333931", text: "Roggenbrot" },
  { id: "2", nummer: "101", gtin: "0012345678905", text: "Brötchen mit Käse" },
  { id: "3", nummer: "102", gtin: "", text: "Käse, 200 g" },
  { id: "4", nummer: "", gtin: "", text: "Kerze" },
];

describe("Eingabe an der Kasse", () => {
  it("unterscheidet Menge, Betrag und Suche", () => {
    expect(leseEingabe("  ")).toEqual({ art: "leer" });
    expect(leseEingabe("6*")).toEqual({ art: "menge", menge: 6 });
    expect(leseEingabe("6*4006381333931")).toEqual({ art: "suche", menge: 6, text: "4006381333931" });
    expect(leseEingabe("3 x Kerze")).toEqual({ art: "suche", menge: 3, text: "Kerze" });
    expect(leseEingabe("4,50")).toEqual({ art: "betrag", menge: 1, betrag: 4_50 });
    expect(leseEingabe("2*12 €")).toEqual({ art: "betrag", menge: 2, betrag: 12_00 });
    // Ohne Komma ist es eine Artikelnummer
    expect(leseEingabe("100")).toEqual({ art: "suche", menge: 1, text: "100" });
    expect(leseEingabe("0*100")).toEqual({ art: "suche", menge: 1, text: "0*100" });
  });

  it("findet einen Artikel über Strichcode, auch ohne führende Null, und über die Nummer", () => {
    expect(artikelZuCode(artikel, "4006381333931")?.id).toBe("1");
    expect(artikelZuCode(artikel, "12345678905")?.id).toBe("2");
    expect(artikelZuCode(artikel, "102")?.id).toBe("3");
    expect(artikelZuCode(artikel, "999")).toBeNull();
    expect(artikelZuCode([...artikel, { ...artikel[0]!, id: "5" }], "100")).toBeNull();
  });

  it("sucht Wörter ohne Rücksicht auf Umlaute und stellt den Wortanfang nach vorn", () => {
    expect(sucheArtikel(artikel, "kase", 5).map((a) => a.id)).toEqual(["3", "2"]);
    expect(sucheArtikel(artikel, "brot", 5).map((a) => a.id)).toEqual(["2", "1"]);
    expect(sucheArtikel(artikel, "käse brot", 5).map((a) => a.id)).toEqual(["2"]);
    expect(sucheArtikel(artikel, "", 5)).toEqual([]);
  });

  it("schlägt Scheine vor, die für die Summe reichen", () => {
    expect(gegebenVorschlaege(18_30)).toEqual([20_00, 50_00, 100_00, 200_00]);
    expect(gegebenVorschlaege(3_20)).toEqual([5_00, 10_00, 20_00, 50_00]);
    expect(gegebenVorschlaege(42_00)).toEqual([45_00, 50_00, 100_00, 200_00]);
    expect(gegebenVorschlaege(20_00)).toEqual([50_00, 100_00, 200_00]);
    expect(gegebenVorschlaege(312_00)).toEqual([315_00, 320_00]);
  });
});
