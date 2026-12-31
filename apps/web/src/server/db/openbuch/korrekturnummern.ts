import { pgTable, smallint, text, timestamp } from "drizzle-orm/pg-core";

/** Eigenes Format für Stornos und Korrekturen; null: Sie zählen mit den Rechnungen (drizzle-openbuch/firmen_0006_korrekturnummern.sql) */
export const korrekturnummern = pgTable("openbuch_korrekturnummern", {
  id: smallint("id").primaryKey().default(1),
  format: text("format"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
