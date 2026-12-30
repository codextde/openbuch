import type { AbwesenheitAngaben, AbwesenheitsartKey, ArbeitgeberanteilRegel, BasisPoints, Cents, EauAntwort, Urlaubsbuchung } from "@haben/core";
import { type AnyPgColumn, boolean, date, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";
import { lohnangaben } from "./lohnbezuege.ts";

/* Abwesenheiten und Urlaubskonto (drizzle-openbuch/lohn-steuer_0003_abwesenheiten.sql) */

export const abwesenheiten = pgTable("openbuch_abwesenheiten", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  art: text("art").$type<AbwesenheitsartKey>().notNull(),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  halbErster: boolean("halb_erster").notNull().default(false),
  halbLetzter: boolean("halb_letzter").notNull().default(false),
  bescheinigungAb: date("bescheinigung_ab", { mode: "string" }),
  folgtAuf: uuid("folgt_auf").references((): AnyPgColumn => abwesenheiten.id, { onDelete: "set null" }),
  arbeitet: boolean("arbeitet").notNull().default(false),
  notiz: text("notiz").notNull().default(""),
  angaben: jsonb("angaben").$type<AbwesenheitAngaben>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Womit die Erstattung einer Krankenkasse gerechnet ist */
export interface AntragRechnung {
  fortgezahlt: Cents;
  arbeitgeberanteil: Cents;
  regel: ArbeitgeberanteilRegel;
  pauschalsatz: BasisPoints;
  satz: BasisPoints;
  /** Nur bis zur Beitragsbemessungsgrenze, nach der Satzung der Kasse */
  begrenzt: boolean;
}

/** Gestellte Erstattungsanträge (lohn-rest_0001_erstattungen.sql) */
export const erstattungsantraege = pgTable("openbuch_erstattungsantraege", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  abwesenheitId: uuid("abwesenheit_id")
    .notNull()
    .references(() => abwesenheiten.id),
  umlage: text("umlage", { enum: ["u1", "u2"] }).notNull(),
  monat: date("monat", { mode: "string" }).notNull(),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }).notNull(),
  kasse: text("kasse").notNull(),
  kasseBetriebsnummer: text("kasse_betriebsnummer").notNull(),
  rechnung: jsonb("rechnung").$type<AntragRechnung>().notNull(),
  betrag: integer("betrag").$type<Cents>().notNull(),
  gutschrift: boolean("gutschrift").notNull().default(false),
  beantragtAm: date("beantragt_am", { mode: "string" }).notNull(),
  verrechnetAm: date("verrechnet_am", { mode: "string" }),
  zurueckgenommenAm: date("zurueckgenommen_am", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Abgefragte und eingegangene Krankmeldungen (lohn-steuer_0005_krankmeldungen.sql) */
export const krankmeldungen = pgTable("openbuch_krankmeldungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  abwesenheitId: uuid("abwesenheit_id")
    .notNull()
    .references(() => abwesenheiten.id, { onDelete: "cascade" }),
  antwort: text("antwort").$type<EauAntwort>().notNull(),
  am: date("am", { mode: "string" }).notNull(),
  von: date("von", { mode: "string" }),
  bis: date("bis", { mode: "string" }),
  notiz: text("notiz").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const urlaubBuchungen = pgTable("openbuch_urlaub_buchungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  jahr: smallint("jahr").notNull(),
  art: text("art").$type<Urlaubsbuchung["art"]>().notNull(),
  /** Zehnteltage */
  tage: integer("tage").notNull(),
  datum: date("datum", { mode: "string" }).notNull(),
  notiz: text("notiz").notNull().default(""),
  lohnangabeId: uuid("lohnangabe_id")
    .unique()
    .references(() => lohnangaben.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
