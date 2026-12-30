import { describe, expect, it } from "vitest";
import { mitZielland, ossHinweis } from "./oss-hinweis.ts";
import { sampleDocument, zeroRateLines } from "./samples.ts";
import { buildEInvoice } from "./xml.ts";

const oss = { taxTreatment: "oss_ware", foreignPlace: { country: "FR", noForeignVat: false } } as const;

describe("Rechnung mit der Steuer des Ziellands", () => {
  it.each(["xrechnung-ubl", "xrechnung-cii"] as const)("schreibt Kategorie S mit dem Satz des Landes und nennt es, in %s", async (format) => {
    const { xml } = await buildEInvoice({ ...sampleDocument({ format, lines: zeroRateLines.map((line) => ({ ...line, taxRate: 2000 })) }), ...oss });
    expect(xml).toMatch(/Percent>20(?:\.00)?</);
    expect(xml).toContain("Ausgewiesen ist die Umsatzsteuer für Frankreich");
    expect(xml).not.toContain("VATEX-EU-O");
  });

  it("nennt das Land auf dem Blatt in der Sprache des Belegs, ohne One-Stop-Shop nichts", () => {
    expect(mitZielland({ ...oss, language: "de" }, "20 %")).toBe("Frankreich 20 %");
    expect(ossHinweis({ ...oss, language: "en" })).toContain("the VAT of France");
    expect(ossHinweis({ taxTreatment: "regulaer", language: "de" })).toBeNull();
    expect(mitZielland({ taxTreatment: "regulaer", language: "de" }, "19 %")).toBe("19 %");
  });
});
