import type { PriceMode, SkontoStufe } from "@haben/core";
import { boolean, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Zahlungsbedingungen mit Namen und die Vorgaben, die OpenBuch an contacts und company ergänzt (editor_0003) */

export const paymentTerms = pgTable("openbuch_payment_terms", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  paymentTermDays: smallint("payment_term_days").notNull(),
  skonto: jsonb("skonto").$type<SkontoStufe[]>().notNull().default([]),
  /** Eigener Satz mit Platzhaltern (BEDINGUNG_PLATZHALTER); leer = der übliche */
  textDe: text("text_de").notNull().default(""),
  textEn: text("text_en").notNull().default(""),
  /** Höchstens eine; Zahlungsziel und Skonto der Firmendaten sind dann dieselben */
  isDefault: boolean("is_default").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type PaymentTerm = typeof paymentTerms.$inferSelect;

/** Dieselbe Tabelle ein zweites Mal beschrieben, damit schema.ts bleibt, wie sie ist */
export const contactDefaults = pgTable("contacts", {
  id: uuid("id").primaryKey(),
  /** Die Datenbank leert sie, sobald Zahlungsziel oder Skonto des Kontakts andere sind */
  paymentTermId: uuid("payment_term_id"),
  /** null = wie die Firma */
  priceMode: text("price_mode").$type<PriceMode>(),
  noGiroCode: boolean("no_giro_code").notNull(),
  noPaymentLink: boolean("no_payment_link").notNull(),
});
export type ContactDefaults = Omit<typeof contactDefaults.$inferSelect, "id">;

export const companyDefaults = pgTable("company", {
  id: smallint("id").primaryKey(),
  priceMode: text("price_mode").$type<PriceMode>().notNull(),
});
