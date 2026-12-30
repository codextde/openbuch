import type { Cents } from "@haben/core";
import { bigint, boolean, customType, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { BenachrichtigungArt, Wege } from "../../../openbuch/benachrichtigung/arten.ts";
import { bankAccounts, session, user } from "../schema.ts";

/* Benachrichtigungen; angelegt in drizzle-openbuch/crm_0002_benachrichtigungen.sql */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const konto = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const benachrichtigungen = pgTable("openbuch_benachrichtigungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: konto(),
  art: text("art").$type<BenachrichtigungArt>().notNull(),
  schluessel: text("schluessel").notNull(),
  titel: text("titel").notNull(),
  text: text("text").notNull().default(""),
  pfad: text("pfad").notNull(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  inApp: boolean("in_app").notNull(),
  gelesenAt: zeit("gelesen_at"),
  mailOffen: boolean("mail_offen").notNull(),
  pushOffen: boolean("push_offen").notNull(),
});

export const benachrichtigungWahl = pgTable("openbuch_benachrichtigung_wahl", {
  id: text("id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  wege: jsonb("wege").$type<Partial<Record<BenachrichtigungArt, Wege>>>().notNull().default({}),
  eingangAb: bigint("eingang_ab", { mode: "number" }).$type<Cents>().notNull().default(0),
  ausgangAb: bigint("ausgang_ab", { mode: "number" }).$type<Cents>().notNull().default(100_000),
  standUnter: bigint("stand_unter", { mode: "number" }).$type<Cents>(),
  mailTakt: text("mail_takt", { enum: ["sofort", "taeglich"] })
    .notNull()
    .default("sofort"),
  mailStunde: smallint("mail_stunde").notNull().default(8),
  mailZuletztAt: zeit("mail_zuletzt_at"),
  ruheVon: smallint("ruhe_von"),
  ruheBis: smallint("ruhe_bis"),
  /** Gescheiterte Versuche hintereinander und wann der nächste ist */
  mailVersuche: smallint("mail_versuche").notNull().default(0),
  mailNaechsterAt: zeit("mail_naechster_at"),
  /** Adresse, die der Mailserver abgelehnt hat; dorthin geht nichts mehr */
  mailAbgelehnt: text("mail_abgelehnt"),
});

export const geseheneUmsaetze = pgTable("openbuch_benachrichtigung_umsaetze", {
  id: uuid("id").primaryKey(),
  gesehenAt: zeit("gesehen_at").notNull().defaultNow(),
});

export const gemeldeteKontostaende = pgTable("openbuch_benachrichtigung_kontostand", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: konto(),
  bankAccountId: uuid("bank_account_id")
    .notNull()
    .references(() => bankAccounts.id, { onDelete: "cascade" }),
  gemeldetAt: zeit("gemeldet_at").notNull().defaultNow(),
});

export const pushSchluessel = pgTable("openbuch_push_schluessel", {
  id: smallint("id").primaryKey().default(1),
  publicKey: text("public_key").notNull(),
  ciphertext: bytea("ciphertext").notNull(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});

export const pushAbos = pgTable("openbuch_push_abos", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: konto(),
  /** Endet sie, enden auch die Mitteilungen */
  sessionId: text("session_id").references(() => session.id, { onDelete: "cascade" }),
  /** Dasselbe mit mehreren Firmen: Die Sitzung steht in der Zentrale, also in einer anderen Datenbank */
  zentraleSitzung: text("zentrale_sitzung"),
  adresseHash: text("adresse_hash").notNull().unique(),
  geraet: text("geraet").notNull().default(""),
  ciphertext: bytea("ciphertext").notNull(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  zuletztAt: zeit("zuletzt_at"),
  /** Warum die letzte Mitteilung nicht ankam; leer, wenn sie ankam */
  fehler: text("fehler").notNull().default(""),
  wartet: uuid("wartet").array().notNull().default([]),
  versuche: smallint("versuche").notNull().default(0),
  naechsterAt: zeit("naechster_at"),
});

export const bankabruf = pgTable("openbuch_bankabruf", {
  id: smallint("id").primaryKey().default(1),
  jeTag: smallint("je_tag").$type<1 | 2 | 4>().notNull().default(1),
});
