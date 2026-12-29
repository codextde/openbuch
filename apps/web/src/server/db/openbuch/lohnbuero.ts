import type { Cents, LohnbueroArt } from "@haben/core";
import { date, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Lohn aus der Abrechnung eines Lohnbüros (drizzle-openbuch/lohn-extern_0002_lohnbuchungen.sql) */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

export const LOHNBUCHUNG_QUELLEN = ["manuell", "datev", "csv"] as const;
export type LohnbuchungQuelle = (typeof LOHNBUCHUNG_QUELLEN)[number];

export const lohnbuchungen = pgTable("openbuch_lohnbuchungen", {
  /** Vom Formular vergeben: Ein zweites Absenden trifft dieselbe Buchung */
  id: uuid("id").primaryKey(),
  /** Erster Tag des Abrechnungsmonats */
  monat: date("monat", { mode: "string" }).notNull(),
  /** Tag der Auszahlung an die Beschäftigten */
  zahltag: date("zahltag", { mode: "string" }).notNull(),
  bezeichnung: text("bezeichnung").notNull().default(""),
  quelle: text("quelle", { enum: LOHNBUCHUNG_QUELLEN }).notNull(),
  ersetztId: uuid("ersetzt_id"),
  angelegtAt: zeit("angelegt_at").notNull().defaultNow(),
});

export const lohnbuchungZeilen = pgTable("openbuch_lohnbuchung_zeilen", {
  id: uuid("id").primaryKey().defaultRandom(),
  lohnbuchungId: uuid("lohnbuchung_id").notNull(),
  position: smallint("position").notNull(),
  art: text("art").$type<LohnbueroArt>().notNull(),
  betrag: integer("betrag").$type<Cents>().notNull(),
  text: text("text"),
  ustBrutto: integer("ust_brutto").$type<Cents>(),
  kost1: text("kost1"),
  kost2: text("kost2"),
});

export const lohnbuchungStornos = pgTable("openbuch_lohnbuchung_stornos", {
  id: uuid("id").primaryKey().defaultRandom(),
  lohnbuchungId: uuid("lohnbuchung_id").notNull(),
  grund: text("grund").notNull(),
  storniertAt: zeit("storniert_at").notNull().defaultNow(),
});

export const lohnbuchungDateien = pgTable("openbuch_lohnbuchung_dateien", {
  id: uuid("id").primaryKey().defaultRandom(),
  lohnbuchungId: uuid("lohnbuchung_id").notNull(),
  sha256: text("sha256").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  hinzugefuegtAt: zeit("hinzugefuegt_at").notNull().defaultNow(),
});
