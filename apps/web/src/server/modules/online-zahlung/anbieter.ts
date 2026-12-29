import type { Zahlungsanbieter } from "../../db/openbuch/online-zahlung.ts";
import type { ZahlAdapter } from "./adapter.ts";
import { mollieZahlung } from "./mollie.ts";
import { paypalZahlung } from "./paypal.ts";
import { stripeZahlung } from "./stripe.ts";

/** Alle Anbieter; ein neuer braucht hier seinen Adapter und seinen Namen in ZAHLUNGSANBIETER samt CHECK der Tabellen */
export const ZAHL_ADAPTER: Record<Zahlungsanbieter, ZahlAdapter> = { stripe: stripeZahlung, mollie: mollieZahlung, paypal: paypalZahlung };
