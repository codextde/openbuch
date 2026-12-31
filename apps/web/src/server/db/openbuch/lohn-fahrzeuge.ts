import { sql } from "drizzle-orm";
import { date, integer, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/** Fahrten mit dem Dienstwagen je Person und Monat (drizzle-openbuch/lohn-b_0001_dienstwagen_fahrten.sql) */
export const dienstwagenFahrten = pgTable(
  "openbuch_dienstwagen_fahrten",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Erster Tag des Monats */
    monat: date("monat", { mode: "string" }).notNull(),
    /** Tage im Monat mit einem Weg zur Arbeit */
    tage: integer("tage").array().notNull().default(sql`'{}'`),
    kmPrivat: integer("km_privat").notNull().default(0),
    kmWege: integer("km_wege").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.employeeId, t.monat)],
);
