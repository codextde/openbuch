import type { BasisPoints, PlanKostenart } from "@haben/core";
import { boolean, date, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Die Tabelle der Pläne mit den eigenen Spalten: mehrere Pläne je Wirtschaftsjahr, einer davon aktiv
 * (drizzle-openbuch/berichte_0003_planungen.sql). BWA und Liquiditätsvorschau nehmen den aktiven.
 */
export const planungen = pgTable("business_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  fiscalYear: integer("fiscal_year").notNull(),
  periodFrom: date("period_from", { mode: "string" }).notNull(),
  periodTo: date("period_to", { mode: "string" }).notNull(),
  basisFrom: date("basis_from", { mode: "string" }).notNull(),
  basisTo: date("basis_to", { mode: "string" }).notNull(),
  distribution: text("distribution", { enum: ["saisonal", "gleichmaessig"] })
    .notNull()
    .default("saisonal"),
  adjustment: integer("adjustment").$type<BasisPoints>().notNull().default(0),
  adjustments: jsonb("adjustments").$type<Partial<Record<PlanKostenart, BasisPoints>>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  name: text("openbuch_name").notNull().default("Plan"),
  aktiv: boolean("openbuch_aktiv").notNull().default(true),
  /** Woraus er entstanden ist, wenn nicht aus Buchungen */
  vorlage: text("openbuch_vorlage").notNull().default(""),
});
