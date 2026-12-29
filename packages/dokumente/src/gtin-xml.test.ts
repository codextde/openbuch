import { describe, expect, it } from "vitest";
import { sampleDocument } from "./samples.ts";
import type { InvoiceDocument, InvoiceFormat } from "./types.ts";
import { buildEInvoice } from "./xml.ts";

// GTIN (BT-157, Item standard identifier) mit Schema 0160; ohne Schema greift BR-64
// https://docs.peppol.eu/poacc/billing/3.0/syntax/ubl-invoice/cac-InvoiceLine/cac-Item/cac-StandardItemIdentification/

/** Nur die zweite Position hat eine GTIN, die erste eine Artikelnummer */
const mitGtin = (doc: InvoiceDocument): InvoiceDocument => ({
  ...doc,
  lines: doc.lines.map((line, i) => (i === 1 ? { ...line, itemNumber: "ET-7", gtin: "4006381333931" } : { ...line, itemNumber: "ET-1" })),
});

describe("GTIN in der E-Rechnung", () => {
  it.each(["zugferd", "xrechnung-cii"] as const)("steht im CII als erstes im Produkt ihrer Position (%s)", async (format) => {
    const doc = mitGtin(sampleDocument({ format }));
    const { xml } = await buildEInvoice(doc);
    expect(xml.match(/<ram:GlobalID schemeID="0160">/g)).toHaveLength(1);
    expect(xml).toMatch(
      /<ram:SpecifiedTradeProduct>\s*<ram:GlobalID schemeID="0160">4006381333931<\/ram:GlobalID>\s*<ram:SellerAssignedID>ET-7<\/ram:SellerAssignedID>\s*<ram:Name>/,
    );
  });

  it.each(["rechnung", "storno"] as const)("steht im UBL zwischen Artikelnummer und Steuer (%s)", async (kind) => {
    const { xml } = await buildEInvoice(mitGtin(sampleDocument({ kind, format: "xrechnung-ubl" })));
    expect(xml.match(/<cac:StandardItemIdentification>/g)).toHaveLength(1);
    expect(xml).toMatch(
      /<cbc:ID>ET-7<\/cbc:ID>\s*<\/cac:SellersItemIdentification>\s*<cac:StandardItemIdentification>\s*<cbc:ID schemeID="0160">4006381333931<\/cbc:ID>\s*<\/cac:StandardItemIdentification>\s*<cac:ClassifiedTaxCategory>/,
    );
  });

  it.each<InvoiceFormat>(["zugferd", "xrechnung-cii", "xrechnung-ubl"])("ohne GTIN bleibt das XML, wie es war (%s)", async (format) => {
    const { xml } = await buildEInvoice(sampleDocument({ format }));
    expect(xml).not.toMatch(/0160|StandardItemIdentification/);
  });
});
