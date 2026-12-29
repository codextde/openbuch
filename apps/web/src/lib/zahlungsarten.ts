import type { PortalSprache } from "./kundenportal.ts";

/* Namen der Zahlungsarten nach den Kürzeln von Stripe, Mollie und PayPal, für die Seite des Kunden und die Einstellungen */

type Name = string | Record<PortalSprache, string>;

const KARTE: Name = { de: "Karte", en: "Card" };
const LASTSCHRIFT: Name = { de: "SEPA-Lastschrift", en: "SEPA direct debit" };
const UEBERWEISUNG: Name = { de: "Überweisung", en: "Bank transfer" };

const NAMEN: Record<string, Name> = {
  card: KARTE,
  creditcard: KARTE,
  sepa_debit: LASTSCHRIFT,
  directdebit: LASTSCHRIFT,
  customer_balance: UEBERWEISUNG,
  banktransfer: UEBERWEISUNG,
  pay_by_bank: UEBERWEISUNG,
  apple_pay: "Apple Pay",
  applepay: "Apple Pay",
  google_pay: "Google Pay",
  googlepay: "Google Pay",
  amazon_pay: "Amazon Pay",
  revolut_pay: "Revolut Pay",
  paypal: "PayPal",
  klarna: "Klarna",
  billie: "Billie",
  link: "Link",
  wero: "Wero",
  eps: "eps",
  ideal: "iDEAL",
  bancontact: "Bancontact",
  twint: "TWINT",
  p24: "Przelewy24",
  przelewy24: "Przelewy24",
  trustly: "Trustly",
  giropay: "giropay",
  sofort: "Sofort",
};

/** Lesbare Namen ohne Doppelte; ein unbekanntes Kürzel bleibt weg, der Anbieter zeigt es dem Kunden selbst */
export const zahlungsartNamen = (kuerzel: readonly string[], sprache: PortalSprache = "de"): string[] => [
  ...new Set(
    kuerzel.flatMap((art) => {
      const name = Object.hasOwn(NAMEN, art) ? NAMEN[art] : undefined;
      return name === undefined ? [] : [typeof name === "string" ? name : name[sprache]];
    }),
  ),
];
