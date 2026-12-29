import type { Cents, OssBerichtigung, OssZeile } from "@haben/core";
import { bigint, date, index, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Tabellen aus drizzle-openbuch/oss_0001_one_stop_shop.sql */
export const ossWechsel = pgTable("openbuch_oss_wechsel", {
  id: uuid("id").primaryKey().defaultRandom(),
  ab: date("ab", { mode: "string" }).notNull().unique(),
  verfahren: text("verfahren", { enum: ["zielland", "inland"] }).notNull(),
  grund: text("grund", { enum: ["schwelle", "verzicht"] }),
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
