import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/** Notiz auf der Entgeltabrechnung eines Monats (drizzle-openbuch/lohn-schluss_0005_notiz.sql) */
export const lohnnotizen = pgTable("openbuch_lohnnotizen", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** Erster Tag des Monats */
  monat: date("monat", { mode: "string" }).notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
