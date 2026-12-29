import { boolean, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";
import { kontenrahmenEnum } from "../schema.ts";

/** Tabellen aus drizzle-openbuch/berichte_0001_datev.sql */

export const datevOptionen = pgTable("openbuch_datev_optionen", {
  id: smallint("id").primaryKey().default(1),
  kontenlaenge: smallint("kontenlaenge").notNull().default(4),
  leistungsdatum: boolean("leistungsdatum").notNull().default(false),
  ustId: boolean("ust_id").notNull().default(false),
  paketMb: smallint("paket_mb").notNull().default(100),
});

export const datevKonten = pgTable("openbuch_datev_konten", {
  id: uuid("id").primaryKey().defaultRandom(),
  kontenrahmen: kontenrahmenEnum("kontenrahmen").notNull(),
  konto: text("konto").notNull(),
  ziel: text("ziel").notNull(),
});

/** `id` ist der Beleg */
export const datevBuchungstexte = pgTable("openbuch_datev_buchungstexte", {
  id: uuid("id").primaryKey(),
  buchungstext: text("buchungstext").notNull(),
});
