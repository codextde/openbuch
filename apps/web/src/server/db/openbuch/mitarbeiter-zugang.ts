import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Zugang eines Mitarbeiters zu den eigenen Unterlagen (drizzle-openbuch/firmen_0007_meine_unterlagen.sql) */

/** `id` ist der Zugang */
export const mitarbeiterZugang = pgTable("openbuch_mitarbeiter_zugang", {
  id: text("id").primaryKey(),
  employeeId: uuid("employee_id").notNull().unique(),
  /** Letzter Tag; null ohne Ende */
  bis: date("bis", { mode: "string" }),
  angelegtAm: timestamp("angelegt_am", { withTimezone: true }).notNull().defaultNow(),
});

/** `id` ist die Einladung */
export const mitarbeiterEinladungen = pgTable("openbuch_mitarbeiter_einladungen", {
  id: uuid("id").primaryKey(),
  employeeId: uuid("employee_id").notNull(),
  bis: date("bis", { mode: "string" }),
});
