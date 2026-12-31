import { z } from "zod";
import { dezimaltext } from "./betrag.ts";
import { gekuerzt } from "./grenzen.ts";

/*
 * Bestellung, wie `POST /api/search/order` von Shopware 6 sie mit `Accept: application/json` liefert; gelesen sind nur die Felder, die
 * OpenBuch braucht. https://shopware.stoplight.io/docs/admin-api/, Entität `order`
 */

const text = z.string().nullish().transform(gekuerzt);
/** Shopware vergibt 32 Zeichen */
const kennung = z.string().max(64);
const zeit = z.string().max(40);
const zahl = z.number().transform(dezimaltext);
const liste = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((werte) => werte ?? []);
const zeitpunkte = { createdAt: zeit, updatedAt: zeit.nullish() };
const zustand = z
  .looseObject({ technicalName: z.string().max(100) })
  .nullish()
  .transform((z) => z?.technicalName ?? "");

/** `price` in `calculatedTaxes` ist der Teil des Preises mit diesem Satz: brutto oder netto wie der Preis selbst */
export const preis = z.looseObject({
  totalPrice: zahl,
  calculatedTaxes: liste(z.looseObject({ tax: zahl, taxRate: z.number(), price: zahl })),
});
export type Preis = z.output<typeof preis>;

const anschrift = z.looseObject({
  firstName: text,
  lastName: text,
  company: text,
  department: text,
  street: text,
  additionalAddressLine1: text,
  additionalAddressLine2: text,
  zipcode: text,
  city: text,
  vatId: text,
  country: z.looseObject({ iso: text }).nullish(),
});
export type Anschrift = z.output<typeof anschrift>;

const zeile = z.looseObject({
  ...zeitpunkte,
  id: kennung,
  parentId: kennung.nullish(),
  type: text,
  label: text,
  quantity: z.number(),
  payload: z
    .looseObject({ productNumber: text, productType: text })
    .nullish()
    // Leer schickt PHP eine Liste statt eines Objekts
    .catch(null),
  states: liste(z.string()),
  price: preis,
});
export type Zeile = z.output<typeof zeile>;

const rueckzahlung = z.looseObject({
  ...zeitpunkte,
  id: kennung,
  reason: text,
  amount: preis,
  stateMachineState: zustand,
  positions: liste(z.looseObject({ orderLineItemId: kennung.nullish(), reason: text, amount: preis })),
});

const zahlung = z.looseObject({
  ...zeitpunkte,
  id: kennung,
  amount: preis,
  stateMachineState: zustand,
  paymentMethod: z.looseObject({ name: text, technicalName: text, translated: z.looseObject({ name: text }).nullish().catch(null) }).nullish(),
  captures: liste(z.looseObject({ externalReference: text, refunds: liste(rueckzahlung) })),
});
export type Zahlung = z.output<typeof zahlung>;

const lieferung = z.looseObject({
  ...zeitpunkte,
  id: kennung,
  stateMachineState: zustand,
  shippingCosts: preis,
  shippingOrderAddress: anschrift.nullish(),
});

export const bestellung = z.looseObject({
  ...zeitpunkte,
  id: kennung,
  orderNumber: text,
  orderDateTime: zeit,
  amountTotal: zahl,
  taxStatus: text,
  shippingCosts: preis,
  currency: z.looseObject({ isoCode: z.string().max(10) }),
  stateMachineState: zustand,
  orderCustomer: z.looseObject({ email: text, firstName: text, lastName: text, company: text, vatIds: liste(text) }).nullish(),
  billingAddress: anschrift.nullish(),
  deliveries: liste(lieferung),
  lineItems: liste(zeile),
  transactions: liste(zahlung),
});
export type Bestellung = z.output<typeof bestellung>;

/** Nur Kennungen, für die Liste der geänderten Bestellungen */
export const nurKennung = z.object({ id: kennung });

export const verlauf = z.object({ createdAt: zeit, referencedId: kennung, toStateMachineState: zustand });
export type Verlauf = z.output<typeof verlauf>;
