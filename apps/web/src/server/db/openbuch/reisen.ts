import type { Cents, Reise, Reiseabrechnung } from "@haben/core";
import { REISENDER_KEYS } from "@haben/core";
import { bigint, boolean, date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Reisekosten (drizzle-openbuch/reisen_0001_reisen.sql) */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Angaben einer Reise ohne das, was in eigenen Spalten steht */
export type Reiseangaben = Omit<Reise, "reisender" | "beginn" | "ende">;

export const reisen = pgTable("openbuch_reisen", {
  id: uuid("id").primaryKey(),
  /** Vergeben beim Buchen, „RK-2026-0001“ */
  nummer: text("nummer"),
  reisender: text("reisender", { enum: REISENDER_KEYS }).notNull(),
  employeeId: uuid("employee_id"),
  gbrPartnerNumber: integer("gbr_partner_number"),
  /** Name der reisenden Person, wie er auf der Abrechnung steht */
  name: text("name").notNull(),
  ziel: text("ziel").notNull().default(""),
  anlass: text("anlass").notNull().default(""),
  notiz: text("notiz").notNull().default(""),
  beginn: date("beginn", { mode: "string" }).notNull(),
  ende: date("ende", { mode: "string" }).notNull(),
  angaben: jsonb("angaben").$type<Reiseangaben>().notNull(),
  abrechnung: jsonb("abrechnung").$type<Reiseabrechnung>().notNull(),
  gesamt: bigint("gesamt", { mode: "number" }).$type<Cents>().notNull(),
  kost1Id: uuid("kost1_id"),
  /** Die stornierte Reise, die diese berichtigt */
  ersetztId: uuid("ersetzt_id"),
  gebuchtAt: zeit("gebucht_at"),
  gebuchtBy: text("gebucht_by"),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const reiseBelege = pgTable(
  "openbuch_reise_belege",
  {
    reiseId: uuid("reise_id").notNull(),
    documentId: uuid("document_id").notNull(),
    /** Die reisende Person hat ihn bezahlt */
    ausgelegt: boolean("ausgelegt").notNull().default(false),
    /** Nur bei Auslagen des Inhabers; leer: am Tag der Rechnung (drizzle-openbuch/reisen_0006_bezahlt_am.sql) */
    bezahltAm: date("bezahlt_am", { mode: "string" }),
  },
  (t) => [primaryKey({ columns: [t.reiseId, t.documentId] })],
);

export const reiseStornos = pgTable("openbuch_reise_stornos", {
  id: uuid("id").primaryKey().defaultRandom(),
  reiseId: uuid("reise_id").notNull(),
  grund: text("grund").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

/** Belegzahlungen, die beim Buchen der Reise entstanden sind (drizzle-openbuch/reisen_0003_posten.sql) */
export const reiseAuslagen = pgTable("openbuch_reise_auslagen", {
  belegzahlungId: uuid("belegzahlung_id").primaryKey(),
  reiseId: uuid("reise_id").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

export const reiseUeberweisungen = pgTable("openbuch_reise_ueberweisungen", {
  ueberweisungId: uuid("ueberweisung_id").primaryKey(),
  reiseId: uuid("reise_id").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});
