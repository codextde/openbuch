import type { Cents, OssBerichtigung, OssZeile } from "@haben/core";
import { bigint, date, index, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { allocations, cashEntries } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/oss_*.sql */

export const ossWechsel = pgTable("openbuch_oss_wechsel", {
  id: uuid("id").primaryKey().defaultRandom(),
  ab: date("ab", { mode: "string" }).notNull().unique(),
  verfahren: text("verfahren", { enum: ["zielland", "inland"] }).notNull(),
  grund: text("grund", { enum: ["schwelle", "verzicht"] }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Anmeldung beim BZSt; `bis` ist der letzte Tag der Teilnahme */
export const ossRegistrierungen = pgTable("openbuch_oss_registrierungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ossMeldungen = pgTable(
  "openbuch_oss_meldungen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jahr: smallint("jahr").notNull(),
    quartal: smallint("quartal").notNull(),
    abgegebenAm: date("abgegeben_am", { mode: "string" }).notNull(),
    zeilen: jsonb("zeilen").$type<OssZeile[]>().notNull(),
    berichtigungen: jsonb("berichtigungen").$type<OssBerichtigung[]>().notNull(),
    zahlbetrag: bigint("zahlbetrag", { mode: "number" }).$type<Cents>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("openbuch_oss_meldungen_quartal").on(t.jahr, t.quartal)],
);

export const ossMeldungRuecknahmen = pgTable("openbuch_oss_meldung_ruecknahmen", {
  meldungId: uuid("meldung_id")
    .primaryKey()
    .references(() => ossMeldungen.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ossEinnahmen = pgTable("openbuch_oss_einnahmen", {
  allocationId: uuid("allocation_id")
    .primaryKey()
    .references(() => allocations.id),
  land: text("land").notNull(),
  leistungstag: date("leistungstag", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ossBareinnahmen = pgTable("openbuch_oss_bareinnahmen", {
  cashEntryId: uuid("cash_entry_id")
    .primaryKey()
    .references(() => cashEntries.id),
  land: text("land").notNull(),
  leistungstag: date("leistungstag", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Verkauf ohne Rechnung mit deutscher Steuer: Land des Privatkunden in der EU, `land` null = zählt nicht zur Schwelle */
export const euVerkaeufe = pgTable("openbuch_eu_verkaeufe", {
  id: uuid("id").primaryKey().defaultRandom(),
  allocationId: uuid("allocation_id")
    .unique()
    .references(() => allocations.id),
  cashEntryId: uuid("cash_entry_id")
    .unique()
    .references(() => cashEntries.id),
  land: text("land"),
  leistungstag: date("leistungstag", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
