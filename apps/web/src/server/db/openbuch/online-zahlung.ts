import type { Cents } from "@haben/core";
import { bigint, boolean, customType, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { bankTransactions, invoices } from "../schema.ts";
import { documentLinks } from "./kundenportal.ts";

/* Online bezahlen; angelegt in drizzle-openbuch/kundenportal_0003_online_zahlung.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const ZAHLUNGSANBIETER = ["stripe", "mollie", "paypal"] as const;
export type Zahlungsanbieter = (typeof ZAHLUNGSANBIETER)[number];

export const ZAHLUNG_STATUS = ["offen", "in_bearbeitung", "bezahlt", "fehlgeschlagen", "abgelaufen"] as const;
export type ZahlungStatus = (typeof ZAHLUNG_STATUS)[number];

/** `zugeordnet`: Der offene Betrag ist entsprechend gesunken, oder der Nutzer hat es gesagt */
export const ZAHLUNG_ERLEDIGT = ["gebucht", "zugeordnet", "erstattet"] as const;

export const paymentSettings = pgTable("openbuch_payment_settings", {
  id: smallint("id").primaryKey().default(1),
  /** Rechnungen ohne eigene Wahl lassen sich online bezahlen */
  byDefault: boolean("by_default").notNull().default(true),
  /** Link zum Bezahlen als QR-Code auf neue Rechnungen drucken */
  printCode: boolean("print_code").notNull().default(false),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const paymentProviders = pgTable("openbuch_payment_providers", {
  provider: text("provider", { enum: ZAHLUNGSANBIETER }).primaryKey(),
  /** Kennung des Kontos beim Anbieter, dieselbe wie beim Abruf der Umsätze */
  accountId: text("account_id").notNull(),
  accountName: text("account_name").notNull().default(""),
  keyHint: text("key_hint").notNull().default(""),
  ciphertext: bytea("ciphertext").notNull(),
  /** Zahlungsarten, die im Konto aktiv sind; leer, wenn der Zugang sie nicht nennt */
  methods: text("methods").array().notNull().default([]),
  /** Was beim Prüfen auffiel, etwa fehlende Rechte */
  notes: text("notes").array().notNull().default([]),
  checkedAt: zeit("checked_at").notNull().defaultNow(),
  lastError: text("last_error").notNull().default(""),
  lastErrorAt: zeit("last_error_at"),
  createdAt: zeit("created_at").notNull().defaultNow(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const invoicePaymentOptions = pgTable("openbuch_invoice_payment_options", {
  invoiceId: uuid("invoice_id")
    .primaryKey()
    .references(() => invoices.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const paymentRequests = pgTable("openbuch_payment_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceId: uuid("invoice_id")
    .notNull()
    .references(() => invoices.id),
  linkId: uuid("link_id")
    .notNull()
    .references(() => documentLinks.id),
  provider: text("provider", { enum: ZAHLUNGSANBIETER }).notNull(),
  accountId: text("account_id").notNull(),
  amount: bigint("amount", { mode: "number" }).$type<Cents>().notNull(),
  currency: text("currency").notNull().default("EUR"),
  /** Skonto, das der Kunde abgezogen hat; die Rechnung ist damit ganz bezahlt */
  discount: bigint("discount", { mode: "number" }).$type<Cents>().notNull().default(0),
  status: text("status", { enum: ZAHLUNG_STATUS }).notNull().default("offen"),
  /** Kennung beim Anbieter: Checkout Session, Payment oder Order; leer, solange er sie noch nicht genannt hat */
  providerRef: text("provider_ref"),
  method: text("method").notNull().default(""),
  /** Kennung, unter der der Umsatz im Konto des Anbieters steht */
  bookingRef: text("booking_ref"),
  failure: text("failure").notNull().default(""),
  /** Beim Anbieter abgeschlossen. Eine ersetzte Zahlung, die er nicht abbrechen kann, bleibt offen, damit eine späte Zahlung nicht verloren geht */
  settled: boolean("settled").notNull().default(false),
  /** Der Umsatz, über den die Zahlung gebucht ist */
  transactionId: uuid("transaction_id").references(() => bankTransactions.id),
  /** Warum OpenBuch den Umsatz nicht buchen konnte; es versucht es stündlich wieder */
  bookingError: text("booking_error").notNull().default(""),
  /** Erstattet oder zurückgebucht, solange die Zahlung nicht zugeordnet ist; ein Teil davon ist nur eine Auskunft */
  refunded: bigint("refunded", { mode: "number" }).$type<Cents>().notNull().default(0),
  /** Wie eine eingegangene Zahlung erledigt ist; bis dahin zahlt der Kunde sie nicht noch einmal, und niemand mahnt sie an */
  cleared: text("cleared", { enum: ZAHLUNG_ERLEDIGT }),
  /** Summe der Zahlungen auf der Rechnung, ab der auch diese zugeordnet sein muss */
  clearedFrom: bigint("cleared_from", { mode: "number" }).$type<Cents>(),
  expiresAt: zeit("expires_at").notNull(),
  paidAt: zeit("paid_at"),
  createdAt: zeit("created_at").notNull().defaultNow(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});
