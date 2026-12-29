import type { BelegEmpfaenger } from "@haben/core";
import { sql } from "drizzle-orm";
import { type AnyPgColumn, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { contactPersons, contacts, documents, invoices, quotes } from "../schema.ts";

/* Eigene Tabellen zu Kontakten und Empfängern (drizzle-openbuch/kontakte_*.sql) */

const namensteile = {
  anrede: text("anrede").notNull().default(""),
  titel: text("titel").notNull().default(""),
  vorname: text("vorname").notNull().default(""),
  nachname: text("nachname").notNull().default(""),
};

/** `id` ist die des Kontakts */
export const kontaktangaben = pgTable("openbuch_kontaktangaben", {
  id: uuid("id")
    .primaryKey()
    .references(() => contacts.id, { onDelete: "cascade" }),
  ...namensteile,
  steuernummer: text("steuernummer").notNull().default(""),
  gln: text("gln").notNull().default(""),
  systemkontakt: text("systemkontakt", { enum: ["laufkundschaft"] }).unique(),
  zusammengefuehrtIn: uuid("zusammengefuehrt_in").references((): AnyPgColumn => contacts.id),
});

/** `id` ist die der Person */
export const personenangaben = pgTable("openbuch_personenangaben", {
  id: uuid("id")
    .primaryKey()
    .references(() => contactPersons.id, { onDelete: "cascade" }),
  ...namensteile,
});

export const belegEmpfaenger = pgTable("openbuch_beleg_empfaenger", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceId: uuid("invoice_id")
    .unique()
    .references(() => invoices.id, { onDelete: "cascade" }),
  quoteId: uuid("quote_id")
    .unique()
    .references(() => quotes.id, { onDelete: "cascade" }),
  empfaenger: jsonb("empfaenger").$type<BelegEmpfaenger>().notNull(),
});

/** `id` ist die des festgeschriebenen Belegs an die Laufkundschaft, `contactId` der später gespeicherte Kontakt */
export const belegKontakte = pgTable("openbuch_beleg_kontakte", {
  id: uuid("id").primaryKey(),
  tabelle: text("tabelle", { enum: ["invoices", "quotes"] }).notNull(),
  contactId: uuid("contact_id")
    .notNull()
    .references(() => contacts.id),
});

/** Kontakt, zu dem ein Beleg heute gehört; der festgeschriebene Beleg nennt weiter seinen eigenen */
export const heutigerKontakt = <T extends string | null = string | null>(beleg: AnyPgColumn, contactId: AnyPgColumn) =>
  sql<T>`haben_openbuch_kontakt(${beleg}, ${contactId})`;

/** Namen, unter denen ein Lieferant auf seinen Rechnungen steht; `schluessel` ist die Form zum Vergleichen */
export const kontaktAliase = pgTable("openbuch_kontakt_aliase", {
  id: uuid("id").primaryKey().defaultRandom(),
  contactId: uuid("contact_id")
    .notNull()
    .references(() => contacts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  schluessel: text("schluessel").notNull(),
});

/** `id` ist die des Belegs, dessen Lieferanten das Auslesen selbst verknüpft hat; `merkmale` nennt, woran */
export const lieferantenErkennung = pgTable("openbuch_lieferanten_erkennung", {
  id: uuid("id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id")
    .notNull()
    .references(() => contacts.id, { onDelete: "cascade" }),
  merkmale: text("merkmale").array().notNull(),
});
