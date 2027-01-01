import { type BasisPoints, type Cents, TOPF_ARTEN } from "@haben/core";
import { bigint, boolean, date, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { bankAccounts } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/konten_0003_toepfe.sql und konten_0007_topf_ziel.sql */

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const topfId = () =>
  uuid("topf_id")
    .notNull()
    .references(() => toepfe.id, { onDelete: "cascade" });

export const toepfe = pgTable("openbuch_toepfe", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  position: smallint("position").notNull().default(0),
  kontoId: uuid("konto_id").references(() => bankAccounts.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Fassungen der Regel; es gilt die mit dem jüngsten `ab` bis zum Tag des Eingangs, am selben Tag die mit dem höchsten `lfd` */
export const topfRegeln = pgTable("openbuch_topf_regeln", {
  id: uuid("id").primaryKey().defaultRandom(),
  topfId: topfId(),
  lfd: bigint("lfd", { mode: "number" }).generatedAlwaysAsIdentity(),
  ab: date("ab", { mode: "string" }).notNull(),
  art: text("art", { enum: TOPF_ARTEN }).notNull(),
  satz: integer("satz").$type<BasisPoints>(),
  betrag: cents("betrag"),
  ziel: cents("ziel"),
  konten: uuid("konten").array().notNull().default([]),
  kontakte: uuid("kontakte").array().notNull().default([]),
  arten: text("arten").array().notNull().default([]),
  aktiv: boolean("aktiv").notNull().default(true),
});

export const topfBewegungen = pgTable("openbuch_topf_bewegungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  topfId: topfId(),
  datum: date("datum", { mode: "string" }).notNull(),
  betrag: cents("betrag").notNull(),
  notiz: text("notiz").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Vorbereitete Umbuchung aufs Rücklagekonto, die den Topf leert, sobald sie ausgeführt ist (reste-bank_0002) */
export const topfUeberweisungen = pgTable("openbuch_topf_ueberweisungen", {
  ueberweisungId: uuid("ueberweisung_id").primaryKey(),
  topfId: topfId(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
