import type { AkteAngaben, AkteArt } from "@haben/core";
import { integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";
import { abwesenheiten } from "./abwesenheiten.ts";

/* Personalakte (drizzle-openbuch/lohn-steuer_0004_personalakte.sql, lohn-steuer_0006_nach_pruefung.sql) */

export const personalakte = pgTable(
  "openbuch_personalakte",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    art: text("art").$type<AkteArt>().notNull(),
    bezeichnung: text("bezeichnung").notNull().default(""),
    /** JJJJ, JJJJ-MM oder JJJJ-MM-TT */
    zeit: text("zeit").notNull(),
    sha256: text("sha256").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    abwesenheitId: uuid("abwesenheit_id").references(() => abwesenheiten.id, { onDelete: "set null" }),
    papierkorbAt: timestamp("papierkorb_at", { withTimezone: true }),
    papierkorbGrund: text("papierkorb_grund").notNull().default(""),
    /** Art und Zeit, unter denen es vorher lag; sie zählen für die Aufbewahrung weiter */
    fruehereAngaben: jsonb("fruehere_angaben").$type<AkteAngaben[]>().notNull().default([]),
    /** Warum Art oder Zeit falsch war und die Frist von vorher nicht mehr gilt */
    aenderungGrund: text("aenderung_grund").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.employeeId, t.sha256)],
);

export const personalakteVermerke = pgTable(
  "openbuch_personalakte_vermerke",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    art: text("art").$type<AkteArt>().notNull(),
    notiz: text("notiz").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.employeeId, t.art)],
);

export const personalakteZugriffe = pgTable("openbuch_personalakte_zugriffe", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id").notNull(),
  /** Hochgeladenes Dokument; fehlt bei erzeugten */
  dokumentId: uuid("dokument_id"),
  gegenstand: text("gegenstand").notNull(),
  art: text("art", { enum: ["angesehen", "heruntergeladen"] }).notNull(),
  userId: text("user_id").notNull(),
  zugriffAt: timestamp("zugriff_at", { withTimezone: true }).notNull().defaultNow(),
});
