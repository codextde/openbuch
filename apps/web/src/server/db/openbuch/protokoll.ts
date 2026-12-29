import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Grund eines Stornos (drizzle-openbuch/rechte_0004_protokoll.sql); `id` ist der stornierende Datensatz */
export const openbuchStornogruende = pgTable("openbuch_stornogruende", {
  id: uuid("id").primaryKey(),
  art: text("art").$type<"rechnung" | "buchung" | "kasse">().notNull(),
  grund: text("grund").notNull(),
  von: text("von").notNull(),
  erstelltAt: timestamp("erstellt_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Gerät und auf Wunsch IP-Adresse je Zeile in `user_logins`, mit derselben `id`; nicht auditiert, damit sich die IP löschen lässt */
export const openbuchAnmeldungen = pgTable("openbuch_anmeldungen", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  userId: text("user_id").notNull(),
  geraet: text("geraet").notNull().default(""),
  ip: text("ip"),
  erstelltAt: timestamp("erstellt_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Sicherheit der Instanz, eine Zeile; fehlt sie, gelten die Vorgaben */
export const openbuchSicherheit = pgTable("openbuch_sicherheit", {
  id: integer("id").primaryKey().default(1),
  ipSpeichern: boolean("ip_speichern").notNull().default(false),
  /** Neue Passwörter auch bei Have I Been Pwned nachschlagen */
  passwortOnline: boolean("passwort_online").notNull().default(false),
});
