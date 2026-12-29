import { computeInvoice, unitPriceFields } from "@haben/core";
import { describe, expect, it } from "vitest";
import { pdfData } from "./pdf.ts";
import { sampleDocument } from "./samples.ts";
import type { SheetData } from "./sheet-text.ts";
import type { InvoiceDocument, InvoiceFormat } from "./types.ts";
import { validateForFormat } from "./validate.ts";
import { buildEInvoice } from "./xml.ts";

// Einzelpreise mit bis zu vier Nachkommastellen: auf dem Blatt und als BT-146 in der E-Rechnung. BT-146 hat in EN 16931 keine
// Grenze bei den Nachkommastellen, der Zeilenbetrag BT-131 zwei (BR-DEC-23); Menge × Preis muss ihn ergeben (PEPPOL-EN16931-R120).

function documentWith(exact: number, options: Partial<InvoiceDocument> = {}): InvoiceDocument {
  const input = { quantity: 12_500_000, unit: "Stk.", ...unitPriceFields(exact), taxRate: 1900 as const, ...(options.lines?.[0] ?? {}) };
  const { totals, lineNets } = computeInvoice([input], options.priceMode ?? "netto");
  const { unitPriceExact, ...line } = input;
  return {
    ...sampleDocument(),
    ...options,
    totals,
    lines: [{ position: 1, description: "Klicks", ...line, ...(unitPriceExact === null ? {} : { unitPriceExact }), net: lineNets[0]! }],
  };
}

const FORMATS: InvoiceFormat[] = ["zugferd", "xrechnung-cii", "xrechnung-ubl"];
const priceIn = (xml: string) => /<(?:ram:ChargeAmount|cbc:PriceAmount)[^>]*>([^<]+)</.exec(xml)![1];
const sheet = (doc: InvoiceDocument) => (pdfData(doc) as SheetData).lines[0]!;

describe("Einzelpreis mit mehr als zwei Nachkommastellen", () => {
  it.each(FORMATS)("steht ganz im XML, der Zeilenbetrag auf Cent (%s)", async (format) => {
    const doc = documentWith(185, { format });
    expect(validateForFormat(doc)).toEqual([]);
    const { xml } = await buildEInvoice(doc);
    expect(priceIn(xml)).toBe("0.0185");
    expect(xml).toMatch(/<(ram:LineTotalAmount|cbc:LineExtensionAmount[^>]*)>231\.25</);
  });

  it("steht auf dem Blatt in Sprache und Währung des Belegs", () => {
    expect(sheet(documentWith(185))).toMatchObject({ unitPrice: "0,0185\u00a0€", net: "231,25\u00a0€" });
    expect(sheet(documentWith(1250)).unitPrice).toBe("0,125\u00a0€");
    expect(sheet(documentWith(185, { language: "en" })).unitPrice).toBe("€0.0185");
    expect(sheet(documentWith(185, { currency: "USD" })).unitPrice).toBe("0,0185\u00a0USD");
    expect(sheet(documentWith(9500)).unitPrice).toBe("0,95\u00a0€");
  });

  it("rechnet den Positionsrabatt vom genauen Betrag und nennt bei Bruttopreisen im XML den Nettopreis", async () => {
    const doc = documentWith(185, { lines: [{ discount: { kind: "prozent", value: 1000 } }] as never });
    expect(sheet(doc).discount).toContain("23,13");
    const { xml } = await buildEInvoice({ ...doc, format: "xrechnung-cii" });
    expect(xml).toMatch(/<ram:ActualAmount>23\.13</);
    const gross = documentWith(185, { priceMode: "brutto", format: "xrechnung-cii" });
    expect(gross.totals.gross).toBe(23_125);
    // 194,33 € netto ÷ 12.500
    expect(Number(priceIn((await buildEInvoice(gross)).xml)) * 12_500).toBeCloseTo(194.33, 2);
  });
});
