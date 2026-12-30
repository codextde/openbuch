import { type Column, sql } from "drizzle-orm";
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { documents, journalEntries } from "../schema.ts";
import { belegzahlungen } from "./belegzahlung.ts";

/* Umbuchung je Barzahlung über 10.000 € am Beleg (drizzle-openbuch/recht-2027_0002_barzahlungen.sql); aufgehoben ist sie mit ihrer Gegenbuchung */

export const barzahlungUmbuchungen = pgTable("openbuch_barzahlung_umbuchungen", {
  journalEntryId: uuid("journal_entry_id")
    .primaryKey()
    .references(() => journalEntries.id),
  documentId: uuid("document_id")
    .notNull()
    .references(() => documents.id),
  /** Zahlung, deren Aufwand umgebucht ist; null: die mit dem Beleg gebuchte, dann gibt es nur sie */
  belegzahlungId: uuid("belegzahlung_id").references(() => belegzahlungen.id),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Ob eine Buchung so eine Umbuchung ist oder sie aufhebt */
export const istBarzahlungUmbuchung = (id: Column, reversesId: Column) =>
  sql<boolean>`exists (select 1 from openbuch_barzahlung_umbuchungen u where u.journal_entry_id in (${id}, ${reversesId}))`;
