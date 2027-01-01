import { boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* OpenBuch-App (drizzle-openbuch/app-server_0001_geraete.sql) */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Ob die Firma die App erlaubt; ohne Zeile nicht */
export const appEinstellung = pgTable("openbuch_app_einstellung", {
  id: integer("id").primaryKey().default(1),
  erlaubt: boolean("erlaubt").notNull().default(false),
});

/** Verbundene Geräte, neben den Sitzungen; `id` ist die Zeile in mcp_tokens der Firma */
export const appGeraete = pgTable("openbuch_app_geraete", {
  id: uuid("id").primaryKey(),
  userId: text("user_id").notNull(),
  firma: integer("firma").notNull(),
  geraet: text("geraet").notNull(),
  angemeldetAt: zeit("angemeldet_at").notNull(),
  stark: boolean("stark").notNull(),
  verbundenAt: zeit("verbunden_at").notNull().defaultNow(),
  zuletztAt: zeit("zuletzt_at").notNull().defaultNow(),
});

/** Offener Einmalcode für die Web-Ansicht, je Gerät einer */
export const appCodes = pgTable("openbuch_app_codes", {
  geraetId: uuid("geraet_id").primaryKey(),
  codeHash: text("code_hash").notNull(),
  ziel: text("ziel").notNull(),
  ablaufAt: zeit("ablauf_at").notNull(),
});

/** Spalte von OpenBuch an `session`: das Gerät, dessen Web-Ansicht die Sitzung gehört */
export const appSitzungen = pgTable("session", { id: text("id").primaryKey(), geraetId: uuid("openbuch_geraet_id") });

/** Zuletzt getauschtes Refresh-Token eines Geräts und ob das neue Paar schon benutzt ist */
export const appErneuerungen = pgTable("openbuch_app_erneuerungen", {
  tokenId: uuid("token_id").primaryKey(),
  vorherHash: text("vorher_hash").notNull(),
  erneuertAt: zeit("erneuert_at").notNull(),
  benutzt: boolean("benutzt").notNull().default(false),
});
