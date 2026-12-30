import type { Belegbedingung } from "@haben/core";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import { bigint, boolean, date, integer, jsonb, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";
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
  /** Abschlag zur Auftragsbestätigung: Zeile des Zahlungsplans, Index ab 0 */
  planRow: smallint("plan_row"),
  /** Sicherheitseinbehalt: Satz in Basispunkten (null = fester Betrag), Betrag und Tag, an dem er fällig wird */
  retentionPercent: integer("retention_percent"),
  retentionAmount: bigint("retention_amount", { mode: "number" }),
  retentionDue: date("retention_due"),
  /** Die am Rechnungstag gültige Freistellungsbescheinigung nennen und anhängen (stammdaten/freistellung.ts) */
  exemptionNote: boolean("exemption_note").notNull().default(false),
  /** Storno und Korrektur: Grund und ob er auf dem Beleg steht */
  reason: text("reason"),
  reasonPrinted: boolean("reason_printed").notNull().default(false),
  /** Korrektur ohne Rechnung in den Büchern: die Rechnungen, die sie betrifft (rechnungen/openbuch/freie-korrektur.ts) */
  concerns: jsonb("concerns").$type<{ number: string; issueDate: string }[]>(),
});

/** Einbehalt vorzeitig fällig gestellt, etwa gegen Bürgschaft */
export const retentionReleases = pgTable("openbuch_retention_releases", {
  id: uuid("id").primaryKey(),
  releasedOn: date("released_on").notNull(),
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

/** Zeile des Zahlungsplans für `select(…).from(invoices)`, zum Angebot oder zur Auftragsbestätigung */
export const planzeileSpalte = sql`coalesce(invoices.payment_plan_row, (select plan_row from openbuch_invoice_extras where id = invoices.id))` as SQL<
  number | null
>;

export const rechnungsspalten = { ...getTableColumns(schema.invoices), title: rechnungstitelSpalte };
export const angebotsspalten = { ...getTableColumns(schema.quotes), title: angebotstitelSpalte };

export const recurringExtras = pgTable("recurring_invoices", {
  id: uuid("id").primaryKey(),
  paymentTerm: jsonb("payment_term").$type<Belegbedingung>(),
  noGiroCode: boolean("no_giro_code").notNull(),
  noPaymentLink: boolean("no_payment_link").notNull(),
  title: text("title"),
});
