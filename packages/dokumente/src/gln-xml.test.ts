import { readEInvoiceDocument } from "@speicherstadt/einvoice/read-document";
import { describe, expect, it } from "vitest";
import { sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { InvoiceFormat } from "./types.ts";
import { buildEInvoice } from "./xml.ts";

const FORMATS: InvoiceFormat[] = ["zugferd", "xrechnung-cii", "xrechnung-ubl"];
const lager = { name: "Muster Zentrallager", strasse: "Lagerweg 7", plz: "80331", ort: "München", land: "DE" };
const mitKundennummer = { ...sampleBuyer, kundennummer: "K-0007" };

describe("GLN in der E-Rechnung (BT-29, BT-46, BT-71)", () => {
  it.each(FORMATS)("steht mit Schema 0088 bei Verkäufer, Käufer und Lieferort (%s)", async (format) => {
    const doc = {
      ...sampleDocument({ format, buyer: { ...mitKundennummer, gln: "4399901000001" } }),
      seller: { ...sampleSeller, gln: "4012345000009" },
      deliveryAddress: { ...lager, gln: "4399902000000" },
    };
    const { xml } = await buildEInvoice(doc);
    const teil = (element: string) => xml.split(`<${element}>`)[1]!.split(`</${element}>`)[0]!;
    const ubl = format === "xrechnung-ubl";
    const id = (gln: string) => (ubl ? `<cbc:ID schemeID="0088">${gln}</cbc:ID>` : `<ram:GlobalID schemeID="0088">${gln}</ram:GlobalID>`);
    expect(teil(ubl ? "cac:AccountingSupplierParty" : "ram:SellerTradeParty")).toContain(id("4012345000009"));
    const kaeufer = teil(ubl ? "cac:AccountingCustomerParty" : "ram:BuyerTradeParty");
    expect(kaeufer).toContain(id("4399901000001"));
    // BT-46 gibt es nur einmal
    expect(kaeufer).not.toContain("K-0007");
    expect(teil(ubl ? "cac:DeliveryLocation" : "ram:ShipToTradeParty")).toContain(id("4399902000000"));
    if (ubl) expect(kaeufer.match(/<cac:PartyIdentification>/g)).toHaveLength(1);
    else expect(kaeufer.indexOf("ram:GlobalID")).toBeLessThan(kaeufer.indexOf("ram:Name"));
  });

  it.each(FORMATS)("lässt das XML ohne GLN, wie es war (%s)", async (format) => {
    const { xml } = await buildEInvoice({ ...sampleDocument({ format, buyer: mitKundennummer }), deliveryAddress: lager });
    expect(xml).not.toContain("0088");
    expect(xml).toContain("K-0007");
  });

  it("liest die Kennungen zurück", async () => {
    const { xml } = await buildEInvoice(sampleDocument({ format: "xrechnung-cii", buyer: { ...sampleBuyer, gln: "4399901000001" } }));
    expect(JSON.stringify(readEInvoiceDocument(xml))).toContain("4399901000001");
  });
});
