import { z } from "zod";
import { dezimaltext } from "./betrag.ts";
import { gekuerzt } from "./grenzen.ts";

/*
 * Bestellung und Belege, wie die REST-API von ePages sie liefert (https://developer.epages.com/apps/data-types.html: order, orderDocument,
 * lineItemContainer); gelesen sind nur die Felder, die OpenBuch braucht.
 */

const text = z.string().nullish().transform(gekuerzt);
const kennung = z.string().max(200);
/** Summen kommen laut Beispiel als Text, laut Tabelle als Zahl */
const betrag = z.union([z.string().max(40), z.number()]).transform((wert) => (typeof wert === "number" ? dezimaltext(wert) : wert));
const zeit = z.string().max(40).nullish();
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
      lineItemId: kennung,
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
  /** Beide setzt der Shop selbst */
  creationDate: z
    .string()
    .max(40)
    .refine((wert) => !Number.isNaN(Date.parse(wert))),
  lastUpdatedOnDate: zeit,
  /** Diese kann auch ein anderes Programm setzen, auf jeden Tag */
  ...{ rejectedOn: zeit, dispatchedOn: zeit, deliveredOn: zeit, paidOn: zeit, returnedOn: zeit },
};

export const ZEITPUNKTE = Object.keys(zeitpunkte) as (keyof typeof zeitpunkte)[];

/** Eintrag der Liste: ohne Positionen, aber mit jedem Zeitpunkt. Mehr bleibt nicht im Speicher, denn die Liste reicht ein Jahr zurück */
export const kopf = z.object({ ...zeitpunkte, orderId: kennung, currencyId: z.string().max(10) });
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
  documentType: z.string().max(100),
  documentNumber: kennung,
  issueDate: zeit,
  creationDate: z.string().max(40),
  lineItemContainer: behaelter.extend({ grandTotal: preis }),
});
export type Beleg = z.output<typeof beleg>;
