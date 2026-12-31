import type { AnlassArt, LohnEndeArt, SvAnlass } from "@haben/core";
import { type AnyPgColumn, boolean, date, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";
import { abwesenheiten } from "./abwesenheiten.ts";

/* Anlässe für Meldungen und was bewusst nicht gemeldet wird (drizzle-openbuch/lohn-meldungen_0003_sv_anlaesse.sql) */

/** Warum der Lohn in OpenBuch endet (drizzle-openbuch/lohn-c_0002_lohn_ende.sql) */
export const lohnEnden = pgTable("openbuch_lohn_ende", {
  id: uuid("id").primaryKey().defaultRandom(),
  art: text("art").$type<LohnEndeArt>().notNull(),
  tag: date("tag", { mode: "string" }).notNull(),
  notiz: text("notiz").notNull().default(""),
  /** Nur bei Insolvenz (drizzle-openbuch/lohn-c_0006_insolvenz_nummer.sql) */
  abgelehnt: boolean("abgelehnt").notNull().default(false),
  unternehmensnummer: text("unternehmensnummer").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
  /** Folgt aus dem Ende des Lohns (Lohn › Beenden oder umziehen); dann nur dort zu ändern */
  endeId: uuid("ende_id").references(() => lohnEnden.id, { onDelete: "cascade" }),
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
