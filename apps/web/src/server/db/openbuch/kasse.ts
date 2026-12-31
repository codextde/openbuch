import type { Cents } from "@haben/core";
import { bigint, date, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { allocations, cashEntries } from "../schema.ts";

/* Kassenbuch für Läden und Gastronomie; angelegt in drizzle-openbuch/bankabgleich_0005_kasse_laden.sql */

/** Tageseinnahme laut Z-Bon; ihre Beträge stehen an den Zeilen des Kassenbuchs */
export const tageseinnahmen = pgTable("openbuch_tageseinnahmen", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: date("date", { mode: "string" }).notNull(),
  zNummer: integer("z_nummer"),
  kasse: text("kasse").notNull().default(""),
  /** ID der Kasse aus dem Export (steuer-rest_0002_kassenabschluesse.sql); null = von Hand eingetragen */
  kassenId: text("kassen_id"),
  gezaehlt: bigint("gezaehlt", { mode: "number" }).$type<Cents>(),
  bestand: bigint("bestand", { mode: "number" }).$type<Cents>().notNull(),
  reversesId: uuid("reverses_id").unique(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Zeilen des Kassenbuchs zu einer Tageseinnahme */
export const tageseinnahmeZeilen = pgTable("openbuch_tageseinnahme_zeilen", {
  cashEntryId: uuid("cash_entry_id")
    .primaryKey()
    .references(() => cashEntries.id),
  tageseinnahmeId: uuid("tageseinnahme_id")
    .notNull()
    .references(() => tageseinnahmen.id),
  anbieter: text("anbieter").notNull().default(""),
});

/** Kartenzahlungen und der Geldtransit am Bankkonto, der sie ausgleicht */
export const kartenauszahlungen = pgTable("openbuch_kartenauszahlungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  cashEntryId: uuid("cash_entry_id")
    .notNull()
    .references(() => cashEntries.id),
  allocationId: uuid("allocation_id")
    .notNull()
    .references(() => allocations.id),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Namen im Kassenbuch für Kassen und Zahlarten aus einem Export (drizzle-openbuch/steuer-rest_0002_kassenabschluesse.sql) */
export const kassenNamen = pgTable(
  "openbuch_kassen_namen",
  {
    art: text("art", { enum: ["kasse", "zahlart"] }).notNull(),
    schluessel: text("schluessel").notNull(),
    name: text("name").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.art, t.schluessel] })],
);
