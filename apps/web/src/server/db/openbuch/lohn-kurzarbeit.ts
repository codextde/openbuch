import type { Cents, KurzarbeitErgebnis } from "@haben/core";
import { boolean, date, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/* Kurzarbeit (drizzle-openbuch/lohn-c_0005_kurzarbeit.sql) */

/** Worauf sich der Betrieb stützt, wenn er weniger arbeiten lässt und zahlt */
export type KurzarbeitGrundlage = "tarif" | "betrieb" | "einzeln";

export const kurzarbeit = pgTable("openbuch_kurzarbeit", {
  id: uuid("id").primaryKey().defaultRandom(),
  abteilung: text("abteilung").notNull().default(""),
  beschaeftigte: integer("beschaeftigte"),
  grundlage: text("grundlage").$type<KurzarbeitGrundlage>().notNull(),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  angezeigtAm: date("angezeigt_am", { mode: "string" }),
  bescheidAm: date("bescheid_am", { mode: "string" }),
  kugNummer: text("kug_nummer").notNull().default(""),
  ausfallNummer: text("ausfall_nummer").notNull().default(""),
  notiz: text("notiz").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const kurzarbeitMonate = pgTable("openbuch_kurzarbeit_monate", {
  id: uuid("id").primaryKey().defaultRandom(),
  kurzarbeitId: uuid("kurzarbeit_id")
    .notNull()
    .references(() => kurzarbeit.id),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** Erster Tag des Monats */
  monat: date("monat", { mode: "string" }).notNull(),
  sollStunden: integer("soll_stunden").notNull(),
  ausfall: integer("ausfall").notNull(),
  krank: integer("krank").notNull().default(0),
  feiertag: integer("feiertag").notNull().default(0),
  soll: integer("soll").$type<Cents>(),
  istZusatz: integer("ist_zusatz").$type<Cents>().notNull().default(0),
  erhoeht: boolean("erhoeht").notNull().default(false),
  ohneSteuer: boolean("ohne_steuer").notNull().default(false),
  vermerk: text("vermerk").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const kurzarbeitAntraege = pgTable("openbuch_kurzarbeit_antraege", {
  id: uuid("id").primaryKey().defaultRandom(),
  kurzarbeitId: uuid("kurzarbeit_id")
    .notNull()
    .references(() => kurzarbeit.id),
  monat: date("monat", { mode: "string" }).notNull(),
  gestelltAm: date("gestellt_am", { mode: "string" }).notNull(),
  betrag: integer("betrag").$type<Cents>().notNull(),
  /** Je Person (employees.id), in der Reihenfolge der Abrechnungsliste */
  werte: jsonb("werte").$type<{ id: string; k: KurzarbeitErgebnis }[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
