// Beispielrechnungen mit GLN bei Verkäufer, Käufer und Lieferort (BT-29, BT-46, BT-71); Teil von BEISPIELRECHNUNGEN
import { publicBuyer, sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { InvoiceDocument, InvoiceFormat } from "./types.ts";

const mitGlnAngaben = (format: InvoiceFormat): InvoiceDocument => ({
  ...sampleDocument({ format, buyer: { ...(format === "zugferd" ? sampleBuyer : publicBuyer), kundennummer: "K-1007", gln: "4399901000001" } }),
  seller: { ...sampleSeller, gln: "4012345000009" },
  deliveryAddress: { name: "Muster Zentrallager", strasse: "Lagerweg 7", plz: "80331", ort: "München", land: "DE", gln: "4399902000000" },
});

export const GLN_ANGABEN: Record<string, InvoiceDocument> = {
  "gln-zugferd": mitGlnAngaben("zugferd"),
  "gln-xrechnung-cii": mitGlnAngaben("xrechnung-cii"),
  "gln-xrechnung-ubl": mitGlnAngaben("xrechnung-ubl"),
};
