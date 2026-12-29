import type { Belegbedingung } from "@haben/core";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import { boolean, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import * as schema from "../schema.ts";

/*
 * Angaben zu Rechnung und Angebot neben den versiegelten Tabellen: übernommene Zahlungsbedingung, eigener Titel, Bezeichnung des
 * Datums und die abgeschalteten QR-Codes. Ohne Zeile gilt überall die Vorgabe. Nach dem Festschreiben gesperrt.
 */

export type Datumsart = "lieferung" | "rechnungsdatum";

export const invoiceExtras = pgTable("openbuch_invoice_extras", {
  id: uuid("id").primaryKey(),
  paymentTerm: jsonb("payment_term").$type<Belegbedingung>(),
  noGiroCode: boolean("no_giro_code").notNull().default(false),
  noPaymentLink: boolean("no_payment_link").notNull().default(false),
  title: text("title"),
  dateKind: text("date_kind").$type<Datumsart>(),
});

export const quoteExtras = pgTable("openbuch_quote_extras", {
  id: uuid("id").primaryKey(),
  paymentTerm: jsonb("payment_term").$type<Belegbedingung>(),
  title: text("title"),
  dateKind: text("date_kind").$type<Datumsart>(),
});

/** Eigener Titel für `select(…).from(invoices)` bzw. `from(quotes)`; null = der übliche der Belegart */
export const rechnungstitelSpalte = sql`(select title from openbuch_invoice_extras where id = invoices.id)` as SQL<string | null>;
export const angebotstitelSpalte = sql`(select title from openbuch_quote_extras where id = quotes.id)` as SQL<string | null>;

export const rechnungsspalten = { ...getTableColumns(schema.invoices), title: rechnungstitelSpalte };
export const angebotsspalten = { ...getTableColumns(schema.quotes), title: angebotstitelSpalte };

export const recurringExtras = pgTable("recurring_invoices", {
  id: uuid("id").primaryKey(),
  paymentTerm: jsonb("payment_term").$type<Belegbedingung>(),
  noGiroCode: boolean("no_giro_code").notNull(),
  noPaymentLink: boolean("no_payment_link").notNull(),
  title: text("title"),
});
