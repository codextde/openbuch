import type { InvoiceDocument } from "./types.ts";

/*
 * GLN in der E-Rechnung mit Schema 0088 nach EN 16931-1 (Codes aus ISO/IEC 6523): Verkäuferkennung BT-29, Käuferkennung
 * BT-46 und Kennung des Lieferorts BT-71. Das Paket @speicherstadt/einvoice kennt an diesen Stellen kein Schema; deshalb
 * kommen die Elemente hier in das fertige XML, an die Stelle, die das jeweilige XSD verlangt. In UBL steht das Schema an
 * cbc:ID, in CII gehört eine Kennung mit Schema in ram:GlobalID (EN 16931-3-2 und 16931-3-3). Das Paket schreibt je Zeile
 * ein Element.
 */

type Beteiligte = Pick<InvoiceDocument, "seller" | "buyer" | "deliveryAddress">;

interface Syntax {
  verkaeufer: string;
  kaeufer: string;
  lieferort: string;
  /** Element, vor dem die Kennung einer Partei bzw. des Lieferorts steht */
  vorPartei: string;
  vorLieferort: string;
  /** Zeilen einer Kennung ohne Einzug */
  partei: (gln: string) => string[];
  ort: (gln: string) => string[];
}

const UBL: Syntax = {
  verkaeufer: "cac:AccountingSupplierParty",
  kaeufer: "cac:AccountingCustomerParty",
  lieferort: "cac:DeliveryLocation",
  vorPartei: "<cac:PostalAddress>",
  vorLieferort: "<cac:Address>",
  partei: (gln) => ["<cac:PartyIdentification>", `\t<cbc:ID schemeID="0088">${gln}</cbc:ID>`, "</cac:PartyIdentification>"],
  ort: (gln) => [`<cbc:ID schemeID="0088">${gln}</cbc:ID>`],
};

const globalId = (gln: string) => [`<ram:GlobalID schemeID="0088">${gln}</ram:GlobalID>`];
const CII: Syntax = {
  verkaeufer: "ram:SellerTradeParty",
  kaeufer: "ram:BuyerTradeParty",
  lieferort: "ram:ShipToTradeParty",
  vorPartei: "<ram:Name>",
  vorLieferort: "<ram:Name>",
  partei: globalId,
  ort: globalId,
};

/** Setzt die Kennung im Abschnitt `element` vor `marke`; `alleine` ersetzt dabei, was dort schon als Kennung steht */
function mitKennung(zeilen: string[], element: string, marke: string, kennung: string[], alleine = false): string[] {
  const von = zeilen.findIndex((zeile) => zeile.trim() === `<${element}>`);
  const vor = zeilen.findIndex((zeile, i) => i > von && zeile.trim().startsWith(marke));
  if (von < 0 || vor < 0) return zeilen;
  const einzug = /^\t*/.exec(zeilen[vor]!)![0];
  const davor = zeilen.slice(0, vor);
  const bisher = davor.findIndex((zeile, i) => i > von && /<(cac:PartyIdentification|ram:ID)>/.test(zeile));
  return [...(alleine && bisher >= 0 ? davor.slice(0, bisher) : davor), ...kennung.map((zeile) => einzug + zeile), ...zeilen.slice(vor)];
}

export function mitGln(xml: string, { seller, buyer, deliveryAddress }: Beteiligte): string {
  if (!seller.gln && !buyer.gln && !deliveryAddress?.gln) return xml;
  const s = xml.includes("<rsm:CrossIndustryInvoice") ? CII : UBL;
  const zeilen = xml.split("\n");
  const verkaeufer = seller.gln ? mitKennung(zeilen, s.verkaeufer, s.vorPartei, s.partei(seller.gln)) : zeilen;
  // BT-46 gibt es höchstens einmal: Mit einer GLN entfällt dort die Kundennummer, im PDF bleibt sie stehen
  const kaeufer = buyer.gln ? mitKennung(verkaeufer, s.kaeufer, s.vorPartei, s.partei(buyer.gln), true) : verkaeufer;
  const lieferort = deliveryAddress?.gln ? mitKennung(kaeufer, s.lieferort, s.vorLieferort, s.ort(deliveryAddress.gln)) : kaeufer;
  return lieferort.join("\n");
}
