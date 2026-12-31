import { z } from "zod";
import { dezimaltext } from "./betrag.ts";

/*
 * Bestellung und Belege, wie die REST-API von ePages sie liefert (https://developer.epages.com/apps/data-types.html: order, orderDocument,
 * lineItemContainer); gelesen sind nur die Felder, die OpenBuch braucht.
 */

const text = z
  .string()
  .nullish()
  .transform((wert) => wert?.trim() ?? "");
/** Summen kommen laut Beispiel als Text, laut Tabelle als Zahl */
const betrag = z.union([z.string(), z.number()]).transform((wert) => (typeof wert === "number" ? dezimaltext(wert) : wert));
const zeit = z.string().nullish();
const liste = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((werte) => werte ?? []);

const preis = z.looseObject({ taxType: text, amount: betrag });
export type Preis = z.output<typeof preis>;
const steuerklasse = z.looseObject({ percentage: z.number().nullish() });
const steuern = liste(z.looseObject({ taxClass: steuerklasse.nullish(), price: preis }));
export type Steuern = z.output<typeof steuern>;

const zeile = z.looseObject({ name: text, lineItemPrice: preis.nullish() });

const behaelter = z.looseObject({
  productLineItems: liste(
    z.looseObject({
      lineItemId: z.string(),
      productId: text,
      sku: text,
      name: text,
      variationString: text,
      quantity: z.looseObject({ amount: z.number() }).nullish(),
      lineItemPrice: preis,
      lineItemCouponDiscount: preis.nullish(),
      taxClass: steuerklasse.nullish(),
    }),
  ),
  shippingPrice: preis.nullish(),
  couponLineItem: zeile.nullish(),
  basketDiscount: zeile.nullish(),
  deposits: liste(zeile.extend({ lineItemProductGuid: text })),
  ecoParticipations: liste(zeile),
  shippingOptions: liste(zeile),
});
export type Behaelter = z.output<typeof behaelter>;

const anschrift = z.looseObject({
  company: text,
  firstName: text,
  lastName: text,
  street: text,
  streetDetails: text,
  addressExtension: text,
  zipCode: text,
  city: text,
  country: text,
  vatId: text,
  emailAddress: text,
});
export type Anschrift = z.output<typeof anschrift>;

const zeitpunkte = {
  creationDate: z.string(),
  lastUpdatedOnDate: zeit,
  ...{ viewedOn: zeit, rejectedOn: zeit, inProcessOn: zeit, pendingOn: zeit, readyForDispatchOn: zeit, partiallyDispatchedOn: zeit, dispatchedOn: zeit },
  ...{ deliveredOn: zeit, partiallyInvoicedOn: zeit, invoicedOn: zeit, partiallyPaidOn: zeit, paidOn: zeit, returnedOn: zeit, closedOn: zeit },
};
export const ZEITPUNKTE = Object.keys(zeitpunkte) as (keyof typeof zeitpunkte)[];

/** Eintrag der Liste: ohne Positionen, aber mit jedem Zeitpunkt */
export const kopf = z.looseObject({ ...zeitpunkte, orderId: z.string(), currencyId: z.string() });
export type Kopf = z.output<typeof kopf>;

export const bestellung = kopf.extend({
  orderNumber: text,
  grandTotal: betrag,
  totalTax: betrag,
  billingAddress: anschrift.nullish(),
  shippingAddress: anschrift.nullish(),
  shippingData: z.looseObject({ shippingMethod: z.looseObject({ name: text }).nullish(), price: preis.nullish(), taxes: steuern }).nullish(),
  paymentData: z
    .looseObject({
      paymentMethod: z.looseObject({ id: text, name: text, providerName: text }).nullish(),
      transactionId: text,
      price: preis.nullish(),
      taxes: steuern,
    })
    .nullish(),
  lineItemContainer: behaelter,
});
export type Bestellung = z.output<typeof bestellung>;

export const beleg = z.looseObject({
  documentType: z.string(),
  documentNumber: z.string(),
  issueDate: zeit,
  creationDate: z.string(),
  lineItemContainer: behaelter.extend({ grandTotal: preis }),
});
export type Beleg = z.output<typeof beleg>;
