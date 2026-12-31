import type { AuslandArt } from "@haben/core";
import { boolean, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/* Wohnsitz im Ausland und Bescheinigungen zum Lohnsteuerabzug (drizzle-openbuch/lohn-c_0003_ausland.sql) */

export const lohnAusland = pgTable("openbuch_lohn_ausland", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  art: text("art").$type<AuslandArt>().notNull(),
  staat: text("staat").notNull(),
  grenzgaenger: boolean("grenzgaenger").notNull().default(false),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  finanzamt: text("finanzamt").notNull().default(""),
  ausgestellt: date("ausgestellt", { mode: "string" }),
  nichtrueckkehrtage: integer("nichtrueckkehrtage").notNull().default(0),
  tageJeWoche: integer("tage_je_woche").notNull().default(5),
  notiz: text("notiz").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
