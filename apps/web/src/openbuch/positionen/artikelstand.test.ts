import { describe, expect, it } from "vitest";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { lineWithArticle } from "../../lib/artikel-position.ts";
import { emptyLine } from "../../lib/editor-lines.ts";
import { abweichung, angeglichen, artikelaenderung, artikelDer, preisFuerArtikel, standGemerkt, standInSprache, zumArtikel } from "./artikelstand.ts";

const artikel: ArticleOption = {
  id: "a1",
  number: "S-6",
  description: "Schraube M6",
  detail: "verzinkt",
  descriptionEn: "Screw M6",
  detailEn: "",
  unit: "Stk.",
  unitPrice: 2,
  unitPriceExact: 185,
  taxRate: 1900,
  priceIncludesTax: false,
  arbeitskosten: false,
  arbeitsanteil: null,
  requiredFields: ["Charge"],
};
const position = (mode: "netto" | "brutto" | null = "netto") => lineWithArticle(emptyLine("Stk.", 1900), artikel, "", "de", mode, null);
const teurer = { ...artikel, unitPrice: 2, unitPriceExact: 199 };

describe("Änderung am Artikel seit dem Einfügen", () => {
  it("gibt es nicht, solange der Artikel gleich ist, auch wenn die Position von Hand abweicht", () => {
    expect(artikelaenderung(zumArtikel(position()), [artikel], "de", "netto")).toBeNull();
    expect(artikelaenderung(zumArtikel({ ...position(), unitPrice: "5,00" }), [artikel], "de", "netto")).toBeNull();
  });

  it("nennt alten und neuen Preis in der Preisart des Belegs", () => {
    expect(artikelaenderung(zumArtikel(position()), [teurer], "de", "netto")).toMatchObject({
      preis: { alt: { unitPriceExact: 185 }, neu: { unitPriceExact: 199 } },
      bezeichnung: null,
      text: null,
      vonHand: false,
    });
    // 0,0199 € netto sind 0,0237 € brutto (19 %)
    expect(artikelaenderung(zumArtikel(position("brutto")), [teurer], "de", "brutto")).toMatchObject({
      preis: { neu: { unitPriceExact: 237 } },
      vonHand: false,
    });
  });

  it("erkennt den von Hand geänderten Preis und schweigt, wenn die Position den neuen schon trägt", () => {
    expect(artikelaenderung(zumArtikel({ ...position(), unitPrice: "0,03" }), [teurer], "de", "netto")).toMatchObject({ vonHand: true });
    expect(artikelaenderung(zumArtikel({ ...position(), unitPrice: "0,0199" }), [teurer], "de", "netto")).toBeNull();
  });

  it("vergleicht Texte ohne die Werte der Pflichtfelder und behält diese beim Übernehmen", () => {
    const line = { ...position(), detail: "verzinkt\nCharge: 4711" };
    expect(artikelaenderung(zumArtikel(line), [artikel], "de", "netto")).toBeNull();
    const aenderung = artikelaenderung(zumArtikel(line), [{ ...artikel, detail: "Edelstahl" }], "de", "netto")!;
    expect(aenderung).toMatchObject({ preis: null, text: { alt: "verzinkt", neu: "Edelstahl" } });
    expect(angeglichen(line, aenderung).detail).toBe("Edelstahl\nCharge: 4711");
  });

  it("ist mit dem Merken des neuen Stands erledigt", () => {
    expect(artikelaenderung(zumArtikel(standGemerkt(position(), teurer, "de")), [teurer], "de", "netto")).toBeNull();
  });

  it("fehlt ohne gemerkten Stand und für archivierte Artikel, die nicht mehr zur Wahl stehen", () => {
    expect(artikelaenderung(zumArtikel({ ...position(), articleState: null }), [teurer], "de", "netto")).toBeNull();
    expect(artikelaenderung(zumArtikel(position()), [], "de", "netto")).toBeNull();
  });

  it("hält einen Sprachwechsel des Belegs nicht für eine Änderung", () => {
    const [englisch] = standInSprache([{ ...position(), description: "Screw M6" }], [artikel], "en");
    expect(artikelaenderung(zumArtikel(englisch!), [artikel], "en", "netto")).toBeNull();
  });
});

describe("Artikel einer Position", () => {
  it("ist der gemerkte, sonst der einzige mit der Nummer", () => {
    const doppelt = { ...artikel, id: "a2" };
    expect(artikelDer({ articleId: "a2", itemNumber: "S-6" }, [artikel, doppelt])?.id).toBe("a2");
    expect(artikelDer({ itemNumber: "S-6" }, [artikel])?.id).toBe("a1");
    expect(artikelDer({ itemNumber: "S-6" }, [artikel, doppelt])).toBeUndefined();
    expect(artikelDer({ itemNumber: "" }, [{ ...artikel, number: "" }])).toBeUndefined();
  });

  it("bekommt Preis und Text der Position in seiner Preisart", () => {
    const line = { ...position("brutto"), unitPrice: "0,0238", description: "Schraube lang" };
    expect(abweichung(zumArtikel(line), artikel, "de", "brutto")).toMatchObject({ bezeichnung: { alt: "Schraube lang", neu: "Schraube M6" } });
    expect(preisFuerArtikel({ unitPrice: 2, unitPriceExact: 238 }, artikel, "brutto")).toEqual({ unitPrice: 2, unitPriceExact: null });
    expect(preisFuerArtikel({ unitPrice: 2, unitPriceExact: 238 }, artikel, null)).toEqual({ unitPrice: 2, unitPriceExact: 238 });
  });
});
