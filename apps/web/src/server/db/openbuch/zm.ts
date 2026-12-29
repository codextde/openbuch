import { boolean, pgTable, smallint, uuid } from "drizzle-orm/pg-core";

/** Tabelle aus drizzle-openbuch/berichte_0002_zm_monatlich.sql */
export const zmWechsel = pgTable("openbuch_zm_wechsel", {
  id: uuid("id").primaryKey().defaultRandom(),
  jahr: smallint("jahr").notNull(),
  monat: smallint("monat").notNull(),
  monatlich: boolean("monatlich").notNull(),
});
