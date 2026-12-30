import { date, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { assetDepreciations, assets } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/konten_0002_anlagen_storno.sql, mit Sperren und Audit-Triggern dort */

const storno = {
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
};

/** Zurückgenommene AfA eines Jahres; die versiegelte Zeile in asset_depreciations bleibt */
export const anlagenAfaStorno = pgTable("openbuch_anlagen_afa_storno", {
  id: uuid("id").primaryKey().defaultRandom(),
  depreciationId: uuid("depreciation_id")
    .notNull()
    .unique()
    .references(() => assetDepreciations.id),
  ...storno,
});

/** Stornierte Anlage; ihre Zeile in assets bleibt */
export const anlagenStorno = pgTable("openbuch_anlagen_storno", {
  id: uuid("id").primaryKey().defaultRandom(),
  assetId: uuid("asset_id")
    .notNull()
    .unique()
    .references(() => assets.id),
  ...storno,
});

export const ANTRIEBE = ["elektro", "hybrid", "andere"] as const;
export type Antrieb = (typeof ANTRIEBE)[number];

export const anlagenAngaben = pgTable("openbuch_anlagen_angaben", {
  assetId: uuid("asset_id")
    .primaryKey()
    .references(() => assets.id, { onDelete: "cascade" }),
  inventarnummer: text("inventarnummer"),
  seriennummer: text("seriennummer").notNull().default(""),
  standort: text("standort").notNull().default(""),
  person: text("person").notNull().default(""),
  antrieb: text("antrieb", { enum: ANTRIEBE }),
  ersetztId: uuid("ersetzt_id")
    .unique()
    .references(() => assets.id),
});

/** Eine Zeile; `monatlichAb` = Tag des Einschaltens, null = AfA einmal im Jahr */
export const afaEinstellung = pgTable("openbuch_afa_einstellung", {
  id: smallint("id").primaryKey().default(1),
  monatlichAb: date("monatlich_ab", { mode: "string" }),
});
