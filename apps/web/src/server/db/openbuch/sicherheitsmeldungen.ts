import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Was alle Inhaber erfahren (drizzle-openbuch/zahlungen_0005_pruefung.sql), nur anhängen */

export const sicherheitsmeldungen = pgTable("openbuch_sicherheitsmeldungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  titel: text("titel").notNull(),
  text: text("text").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sicherheitsmeldungenGelesen = pgTable("openbuch_sicherheitsmeldungen_gelesen", {
  id: uuid("id").primaryKey().defaultRandom(),
  meldungId: uuid("meldung_id").notNull(),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
