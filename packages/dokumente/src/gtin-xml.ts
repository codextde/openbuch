import type { InvoiceDocumentLine } from "./types.ts";

/** Kennung der GTIN in der ISO-6523-Liste der EN 16931 (BT-157-1, Pflicht nach BR-64) */
const SCHEMA = "0160";

/**
 * Setzt die GTIN (BT-157) ins fertige XML; @speicherstadt/einvoice kennt das Feld beim Schreiben nicht. Die Elemente stehen dort in
 * der Reihenfolge der Positionen. UBL: cac:StandardItemIdentification hinter der Artikelnummer, vor der Steuer; CII: ram:GlobalID als
 * erstes im Produkt. Eine Ziffernfolge braucht kein Maskieren.
 */
export function mitGtin(xml: string, lines: readonly Pick<InvoiceDocumentLine, "gtin">[]): string {
  if (!lines.some((line) => line.gtin)) return xml;
  const rest = [...lines];
  const einsetzen = (element: (gtin: string, einzug: string) => string) => (treffer: string, einzug: string) => {
    const gtin = rest.shift()?.gtin;
    return gtin ? element(gtin, einzug) + treffer : treffer;
  };
  return xml
    .replace(
      /^(\t+)<cac:ClassifiedTaxCategory>/gm,
      einsetzen(
        (gtin, t) => `${t}<cac:StandardItemIdentification>\n${t}\t<cbc:ID schemeID="${SCHEMA}">${gtin}</cbc:ID>\n${t}</cac:StandardItemIdentification>\n`,
      ),
    )
    .replace(
      /(?<=<ram:SpecifiedTradeProduct>\n)(\t+)/g,
      einsetzen((gtin, t) => `${t}<ram:GlobalID schemeID="${SCHEMA}">${gtin}</ram:GlobalID>\n`),
    );
}
