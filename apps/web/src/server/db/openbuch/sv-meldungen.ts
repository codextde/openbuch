import type { AnlassArt, SvAnlass } from "@haben/core";
import { type AnyPgColumn, date, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";
import { abwesenheiten } from "./abwesenheiten.ts";

/* Anlässe für Meldungen und was bewusst nicht gemeldet wird (drizzle-openbuch/lohn-meldungen_0003_sv_anlaesse.sql) */

export const svAnlaesse = pgTable("openbuch_sv_anlaesse", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  art: text("art").$type<AnlassArt>().notNull(),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  angaben: jsonb("angaben").$type<SvAnlass["angaben"]>().notNull(),
  /** Aus dieser Abwesenheit abgeleitet; dann nur dort zu ändern */
  abwesenheitId: uuid("abwesenheit_id").references(() => abwesenheiten.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const svVerzichte = pgTable("openbuch_sv_verzichte", {
  id: uuid("id").primaryKey().defaultRandom(),
  gegenstand: text("gegenstand").notNull(),
  titel: text("titel").notNull(),
  datum: date("datum", { mode: "string" }).notNull(),
  grund: text("grund").notNull(),
  revokesId: uuid("revokes_id").references((): AnyPgColumn => svVerzichte.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
