import type { Cents } from "@haben/core";
import { bigint, customType, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { ladenkassen, ladenkasseVorgaenge } from "./ladenkasse.ts";

/* Kartengeräte der Ladenkasse; angelegt in drizzle-openbuch/kasse_0002_kartengeraete.sql, mit Sperren und Audit-Triggern dort */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const KARTENANBIETER = ["sumup", "stripe"] as const;
export type KartenanbieterArt = (typeof KARTENANBIETER)[number];

export const ladenkasseKartengeraete = pgTable("openbuch_ladenkasse_kartengeraete", {
  id: uuid("id").primaryKey().defaultRandom(),
  kasseId: uuid("kasse_id")
    .notNull()
    .references(() => ladenkassen.id),
  anbieter: text("anbieter", { enum: KARTENANBIETER }).notNull(),
  umgebung: text("umgebung", { enum: ["test", "echt"] }).notNull(),
  name: text("name").notNull(),
  haendler: text("haendler").notNull().default(""),
  geraet: text("geraet").notNull(),
  ciphertext: bytea("ciphertext"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  getrenntAm: timestamp("getrennt_am", { withTimezone: true }),
});

export const ladenkasseKartenzahlungen = pgTable("openbuch_ladenkasse_kartenzahlungen", {
  id: uuid("id").primaryKey(),
  vorgangId: uuid("vorgang_id")
    .notNull()
    .references(() => ladenkasseVorgaenge.id),
  geraetId: uuid("geraet_id")
    .notNull()
    .references(() => ladenkasseKartengeraete.id),
  betrag: bigint("betrag", { mode: "number" }).$type<Cents>().notNull(),
  stand: text("stand", { enum: ["laeuft", "bezahlt", "gescheitert"] })
    .notNull()
    .default("laeuft"),
  kennung: text("kennung"),
  grund: text("grund").notNull().default(""),
  entschiedenVon: text("entschieden_von"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  beendetAm: timestamp("beendet_am", { withTimezone: true }),
});
