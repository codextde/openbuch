import { type SQL, sql } from "drizzle-orm";
import { boolean, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { vatReturns } from "../schema.ts";

/* Voranmeldungen: Vermerke zu späteren Buchungen und ersetzte Anmeldungen (drizzle-openbuch/zahlungen_0002_steuern.sql) */

const zeitpunkt = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

/** „Erledigt mit Begründung“ zu einer Buchung nach der Meldung; nur anhängen, der letzte Vermerk gilt */
export const ustAenderungVermerke = pgTable("openbuch_ust_aenderung_vermerke", {
  id: uuid("id").primaryKey().defaultRandom(),
  vatReturnId: uuid("vat_return_id").notNull(),
  journalEntryId: uuid("journal_entry_id").notNull(),
  erledigt: boolean("erledigt").notNull(),
  begruendung: text("begruendung").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Für den falschen Zeitraum gesendete Voranmeldungen; nur anhängen, der letzte Eintrag gilt */
export const ustErsetzt = pgTable("openbuch_ust_ersetzt", {
  id: uuid("id").primaryKey().defaultRandom(),
  vatReturnId: uuid("vat_return_id").notNull(),
  ersetzt: boolean("ersetzt").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Bedingung an vat_returns: die Anmeldung ist nicht durch eine für den richtigen Zeitraum ersetzt */
export const nichtErsetzt = (): SQL => sql`not haben_openbuch_ust_ersetzt(${vatReturns.id})`;
