import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Tabelle aus drizzle-openbuch/steuer-rest_0001_kapest_vermerk.sql */
export const kapestVermerke = pgTable("openbuch_kapest_vermerke", {
  dividendId: uuid("dividend_id").primaryKey(),
  abgegebenAm: date("abgegeben_am").notNull(),
  transferticket: text("transferticket"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
