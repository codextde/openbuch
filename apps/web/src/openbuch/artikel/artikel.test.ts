import { describe, expect, it } from "vitest";
import { gezeigteArtikel, marge } from "../../lib/artikel-liste.ts";
import { csvAdresse } from "./kopie.ts";
import { margeText } from "./stammfelder.ts";
import { behandlungNachArt } from "./steuer-nach-art.ts";
import { loeschErgebnis } from "./use-artikel-aktionen.ts";

const artikel = (id: string, over: object = {}) => ({
  id,
  number: "",
  gtin: "",
  description: id,
  detail: "",
  note: "",
  kind: "produkt" as const,
  unitPrice: 100,
  unitPriceExact: null,
  archivedAt: null,
  updatedAt: new Date("2026-01-01"),
  ...over,
});

describe("Artikelliste", () => {
  const liste = [
    artikel("Kabel", { number: "A-10", unitPrice: 2, unitPriceExact: 185 }),
    artikel("Beratung", { kind: "dienstleistung", unitPrice: 9000 }),
    artikel("Apfel", { number: "A-9", gtin: "4006381333931", unitPrice: 2 }),
    artikel("Alt", { archivedAt: new Date("2026-02-01") }),
  ];
  const namen = (suche: Parameters<typeof gezeigteArtikel>[1]) => gezeigteArtikel(liste, suche).map((a) => a.id);

  it("ordnet Nummern als Zahlen, ohne Nummer hinten, und Preise genau", () => {
    expect(namen({})).toEqual(["Apfel", "Kabel", "Beratung"]);
    expect(namen({ sort: "preis" })).toEqual(["Beratung", "Apfel", "Kabel"]);
    expect(namen({ sort: "bezeichnung", dir: "ab" })).toEqual(["Kabel", "Beratung", "Apfel"]);
  });

  it("filtert nach Archiv, Art und Text, auch nach der GTIN", () => {
    expect(namen({ archiv: true })).toEqual(["Alt"]);
    expect(namen({ art: "dienstleistung" })).toEqual(["Beratung"]);
    expect(namen({ suche: " 40063 " })).toEqual(["Apfel"]);
  });

  it("gibt dem Export die Filter der Seite mit", () => {
    expect(csvAdresse({ archiv: true, art: "produkt", suche: "M & S" })).toBe("/api/artikel/csv?archiv=true&art=produkt&suche=M+%26+S");
  });
});

describe("Marge", () => {
  it("rechnet mit dem genauen Nettopreis", () => {
    expect(marge(1850, 1110)).toBe(0.4);
    expect(marge(1850, null)).toBeNull();
    expect(margeText({ unitPrice: 11_900 }, 1900, true, 600_000, "Stk.")).toBe("Marge 40\u00a0%: 40,00 € je Stk., netto.");
  });
});

describe("Umsatzsteuer nach der Art der Artikel", () => {
  const katalog = [
    { id: "ware", kind: "produkt" as const },
    { id: "dienst", kind: "dienstleistung" as const },
  ];
  const zeile = (articleId: string | null) => ({ articleId, description: "Text" });

  it("schlägt für Ware die Lieferung und für Leistungen Reverse Charge vor", () => {
    expect(behandlungNachArt("reverse_charge", [zeile("ware")], katalog)).toEqual({ art: "produkt", behandlung: "ig_lieferung" });
    expect(behandlungNachArt("ausfuhr", [zeile("dienst"), zeile("dienst")], katalog)).toEqual({ art: "dienstleistung", behandlung: "drittland" });
  });

  it("schweigt bei passender, gemischter und freier Position und im Inland", () => {
    expect(behandlungNachArt("ig_lieferung", [zeile("ware")], katalog)).toBeNull();
    expect(behandlungNachArt("reverse_charge", [zeile("ware"), zeile("dienst")], katalog)).toBeNull();
    expect(behandlungNachArt("reverse_charge", [zeile("ware"), zeile(null)], katalog)).toBeNull();
    expect(behandlungNachArt("regulaer", [zeile("ware")], katalog)).toBeNull();
  });
});

it("sagt nach dem Löschen, was geblieben ist", () => {
  expect(loeschErgebnis({ geloescht: 2, benutzt: 0 })).toBe("2 Artikel gelöscht.");
  expect(loeschErgebnis({ geloescht: 0, benutzt: 1 })).toBe(
    "1 Artikel steht auf Belegen oder in Vorlagen und bleibt. Archiviere, was du nicht mehr anbietest.",
  );
});
