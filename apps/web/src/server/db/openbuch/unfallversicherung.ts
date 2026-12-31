import type { UvZuordnung } from "@haben/core";
import { date, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/* Gefahrtarifstellen, Aufteilung je Person und aufgezeichnete Stunden (drizzle-openbuch/lohn-c_0001_unfallversicherung.sql) */

export const uvTarifstellen = pgTable("openbuch_uv_tarifstellen", {
  id: uuid("id").primaryKey().defaultRandom(),
  nummer: text("nummer").notNull(),
  name: text("name").notNull().default(""),
  abJahr: integer("ab_jahr").notNull(),
  bisJahr: integer("bis_jahr"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

const zeiten = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

const employeeId = () =>
  uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" });

export const uvZuordnungen = pgTable(
  "openbuch_uv_zuordnungen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: employeeId(),
    ab: date("ab", { mode: "string" }).notNull(),
    anteile: jsonb("anteile").$type<UvZuordnung["anteile"]>().notNull(),
    ...zeiten,
  },
  (t) => [unique().on(t.employeeId, t.ab)],
);

export const uvStunden = pgTable(
  "openbuch_uv_stunden",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: employeeId(),
    jahr: integer("jahr").notNull(),
    /** Hundertstelstunden */
    stunden: integer("stunden").notNull(),
    ...zeiten,
  },
  (t) => [unique().on(t.employeeId, t.jahr)],
);
