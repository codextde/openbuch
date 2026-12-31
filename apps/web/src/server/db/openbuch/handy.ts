import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Sperre je Browser nach zehn Minuten ohne Benutzung (drizzle-openbuch/mobil_0001_handy.sql) */
export const openbuchAppSperren = pgTable("openbuch_app_sperren", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  geraet: text("geraet").notNull().default(""),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  sessionId: text("session_id"),
  aktivAt: zeit("aktiv_at").notNull().defaultNow(),
});

/** Belege, die der Lauf der Benachrichtigungen schon angesehen hat */
export const geseheneBelege = pgTable("openbuch_benachrichtigung_belege", {
  id: uuid("id").primaryKey(),
  gesehenAt: zeit("gesehen_at").notNull().defaultNow(),
});

/** Wie oft ein Abruf ohne eigenes Protokoll nacheinander gescheitert ist */
export const abrufStoerungen = pgTable("openbuch_abruf_stoerungen", {
  quelle: text("quelle").primaryKey(),
  seitAt: zeit("seit_at").notNull(),
  zuletztAt: zeit("zuletzt_at").notNull(),
  versuche: integer("versuche").notNull(),
});
