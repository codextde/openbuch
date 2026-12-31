import type { ArbeitswegMethode, ArbeitswegMonat, Cents } from "@haben/core";
import { bigint, date, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Wege zwischen Wohnung und Betriebsstätte mit einem betrieblichen Fahrzeug (drizzle-openbuch/reisen_0005_arbeitswege.sql) */

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Genau eins davon: Anlage, Leasingfahrzeug oder ein Fahrzeug des Fahrtenbuchs ohne beides */
const fahrzeug = {
  assetId: uuid("asset_id"),
  leasedVehicleId: uuid("leased_vehicle_id"),
  vehicleId: uuid("vehicle_id"),
};

export const arbeitswege = pgTable("openbuch_arbeitswege", {
  id: uuid("id").primaryKey().defaultRandom(),
  ...fahrzeug,
  /** Monatserster */
  monat: date("monat", { mode: "string" }).notNull(),
  km: integer("km").notNull(),
  tage: integer("tage").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const arbeitswegJahre = pgTable("openbuch_arbeitsweg_jahre", {
  id: uuid("id").primaryKey().defaultRandom(),
  ...fahrzeug,
  jahr: smallint("jahr").notNull(),
  methode: text("methode").$type<ArbeitswegMethode["art"]>().notNull(),
  monate: jsonb("monate").$type<ArbeitswegMonat[]>().notNull(),
  entnahmeJeMonat: cents("entnahme_je_monat"),
  gesamtkosten: cents("gesamtkosten"),
  kmWege: integer("km_wege"),
  kmGesamt: integer("km_gesamt"),
  kosten: cents("kosten").notNull(),
  pauschale: cents("pauschale").notNull(),
  abziehbar: cents("abziehbar").notNull(),
  nichtAbziehbar: cents("nicht_abziehbar").notNull(),
  entnahmeMinderung: cents("entnahme_minderung").notNull(),
  journalEntryId: uuid("journal_entry_id").notNull(),
  reversesId: uuid("reverses_id"),
  createdAt: zeit("created_at").notNull().defaultNow(),
});
