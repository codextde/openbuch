import type { Cents } from "@haben/core";
import { bigint, boolean, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { cashEntries, documents, journalEntries } from "../schema.ts";

/* Zahlung am Beleg; angelegt in drizzle-openbuch/bankabgleich_0004_belegzahlung.sql */

/** Angaben zur Zahlung eines Belegs: Abbuchung, IBAN, Skonto */
export const belegZahlungsangaben = pgTable("openbuch_beleg_zahlungsangaben", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  abbuchung: boolean("abbuchung").notNull().default(false),
  abbuchungAm: date("abbuchung_am", { mode: "string" }),
  mandat: text("mandat").notNull().default(""),
  iban: text("iban").notNull().default(""),
  skontoProzent: integer("skonto_prozent"),
  skontoTage: integer("skonto_tage"),
  skontoBasis: bigint("skonto_basis", { mode: "number" }).$type<Cents>(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Spätere Zahlungen bar oder privat; Betrag wie bei allocations, aufgehoben wird per Gegenzeile */
export const belegzahlungen = pgTable("openbuch_belegzahlungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id")
    .notNull()
    .references(() => documents.id),
  weg: text("weg", { enum: ["kasse", "privat", "posten", "darlehen"] }).notNull(),
  date: date("date", { mode: "string" }).notNull(),
  amount: bigint("amount", { mode: "number" }).$type<Cents>().notNull(),
  journalEntryId: uuid("journal_entry_id")
    .notNull()
    .unique()
    .references(() => journalEntries.id),
  cashEntryId: uuid("cash_entry_id")
    .unique()
    .references(() => cashEntries.id),
  reversesId: uuid("reverses_id").unique(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
