import { type Cents, DARLEHEN_LAUFZEIT_KEYS, POSTEN_ART_KEYS, POSTEN_TEILE } from "@haben/core";
import { bigint, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Sonstige Forderungen und Verbindlichkeiten (drizzle-openbuch/reisen_0003_posten.sql) */

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const tag = (name: string) => date(name, { mode: "string" });
const zeit = (name: string) => timestamp(name, { withTimezone: true });

export const posten = pgTable("openbuch_posten", {
  id: uuid("id").primaryKey().defaultRandom(),
  art: text("art", { enum: POSTEN_ART_KEYS }).notNull(),
  bezeichnung: text("bezeichnung").notNull(),
  partner: text("partner").notNull().default(""),
  contactId: uuid("contact_id"),
  beginn: tag("beginn").notNull(),
  /** Erwartetes Ende */
  ende: tag("ende"),
  /** Vereinbarter Betrag, wenn er feststeht */
  betrag: cents("betrag"),
  laufzeit: text("laufzeit", { enum: DARLEHEN_LAUFZEIT_KEYS }).notNull().default("ohne"),
  zinssatz: integer("zinssatz"),
  notiz: text("notiz").notNull().default(""),
  reiseId: uuid("reise_id"),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

/** Was den Posten bewegt; Betrag und Tag stehen an der verwiesenen Zeile, nur bei einer eigenen Buchung hier */
export const postenBewegungen = pgTable("openbuch_posten_bewegungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  postenId: uuid("posten_id").notNull(),
  teil: text("teil", { enum: POSTEN_TEILE }).notNull().default("kapital"),
  allocationId: uuid("allocation_id"),
  cashEntryId: uuid("cash_entry_id"),
  belegzahlungId: uuid("belegzahlung_id"),
  journalEntryId: uuid("journal_entry_id"),
  datum: tag("datum"),
  betrag: cents("betrag"),
  text: text("text").notNull().default(""),
  reversesId: uuid("reverses_id"),
  createdAt: zeit("created_at").notNull().defaultNow(),
});
