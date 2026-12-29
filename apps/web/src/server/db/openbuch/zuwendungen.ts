import type { Cents } from "@haben/core";
import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Empfänger von Geschenken und freiwilligen Leistungen (drizzle-openbuch/lohn-extern_0003_zuwendungen.sql) */

export const zuwendungen = pgTable("openbuch_zuwendungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  art: text("art", { enum: ["geschenk", "mitarbeiter"] }).notNull(),
  empfaenger: text("empfaenger").notNull(),
  /** Geschenke netto, ohne Vorsteuerabzug brutto; Sachbezüge brutto */
  betrag: integer("betrag").$type<Cents>().notNull(),
  angelegtAt: timestamp("angelegt_at", { withTimezone: true }).notNull().defaultNow(),
});
