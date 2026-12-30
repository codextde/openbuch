import type { BasisPoints, U1Tarif } from "@haben/core";
import { date, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/* Krankenkassen und ihre Sätze (drizzle-openbuch/lohn-meldungen_0001_krankenkassen.sql) */

export const krankenkassen = pgTable("openbuch_krankenkassen", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  betriebsnummer: text("betriebsnummer").notNull().unique(),
  zahlungsart: text("zahlungsart", { enum: ["ueberweisung", "lastschrift"] })
    .notNull()
    .default("ueberweisung"),
  /** Tag, an dem das SEPA-Mandat erteilt ist */
  mandatAm: date("mandat_am", { mode: "string" }),
  iban: text("iban").notNull().default(""),
  /** Umlagekasse, wenn eine andere Stelle die Umlagen und Erstattungen führt */
  umlagekasse: text("umlagekasse").notNull().default(""),
  notiz: text("notiz").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const krankenkassenSaetze = pgTable(
  "openbuch_krankenkassen_saetze",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kasseId: uuid("kasse_id")
      .notNull()
      .references(() => krankenkassen.id, { onDelete: "cascade" }),
    gueltigAb: date("gueltig_ab", { mode: "string" }).notNull(),
    zusatzbeitrag: integer("zusatzbeitrag").$type<BasisPoints>().notNull(),
    u1Tarife: jsonb("u1_tarife").$type<U1Tarif[]>().notNull().default([]),
    /** Gewählter Tarif, genannt mit seinem Erstattungssatz; null ohne Wahl */
    u1Erstattung: integer("u1_erstattung").$type<BasisPoints>(),
    u2: integer("u2").$type<BasisPoints>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.kasseId, t.gueltigAb)],
);
