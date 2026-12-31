import { boolean, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Tabellen aus drizzle-openbuch/steuer-rest_0003_kanzleiversand.sql */

export const kanzleiversand = pgTable("openbuch_kanzleiversand", {
  id: integer("id").primaryKey().default(1),
  aktiv: boolean("aktiv").notNull().default(false),
  adresseEingang: text("adresse_eingang").notNull().default(""),
  adresseAusgang: text("adresse_ausgang").notNull().default(""),
  ab: date("ab", { mode: "string" }).notNull(),
  nurGebucht: boolean("nur_gebucht").notNull().default(true),
  mitXml: boolean("mit_xml").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const kanzleisendungen = pgTable("openbuch_kanzleisendungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  art: text("art", { enum: ["rechnung", "beleg", "direktbuchung", "kasse"] }).notNull(),
  quelleId: uuid("quelle_id").notNull(),
  adresse: text("adresse").notNull(),
  status: text("status", { enum: ["laeuft", "gesendet", "fehler", "ungewiss", "geht_nicht"] }).notNull(),
  fehler: text("fehler"),
  versuche: integer("versuche").notNull().default(1),
  gesendetAm: timestamp("gesendet_am", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
