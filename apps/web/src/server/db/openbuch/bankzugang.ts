import type { Cents } from "@haben/core";
import { bigint, boolean, customType, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Zugang zur Bank (drizzle-openbuch/zahlungen_0003_bankzugang.sql) */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();

/** Eigener FinTS-Zugang einer Person zu den Konten einer Verbindung; `ciphertext` hält nur Bankdaten, nie die PIN */
export const fintsZugaenge = pgTable("openbuch_fints_zugaenge", {
  id: uuid("id").primaryKey().defaultRandom(),
  connectionId: uuid("connection_id").notNull(),
  userId: text("user_id").notNull(),
  login: text("login").notNull(),
  customerId: text("customer_id"),
  ciphertext: bytea("ciphertext").notNull(),
  tanMethod: integer("tan_method"),
  tanMedium: text("tan_medium"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Stand, den die Bank zuletzt genannt hat; nur zur Anzeige */
export const kontostaende = pgTable("openbuch_kontostaende", {
  bankAccountId: uuid("bank_account_id").primaryKey(),
  gebucht: cents("gebucht"),
  vorgemerkt: cents("vorgemerkt"),
  kreditlinie: cents("kreditlinie"),
  verfuegbar: cents("verfuegbar"),
  tag: date("tag").notNull(),
  abgerufenAm: timestamp("abgerufen_am", { withTimezone: true }).notNull().defaultNow(),
});

/** Elektronische Kontoauszüge je Konto; eine Zeile entsteht, sobald die Bank sie für das Konto anbietet */
export const auszugabrufe = pgTable("openbuch_auszugabrufe", {
  id: uuid("id").primaryKey().defaultRandom(),
  bankAccountId: uuid("bank_account_id").notNull().unique(),
  aktiv: boolean("aktiv").notNull().default(false),
  versuchAm: date("versuch_am"),
  meldung: text("meldung").notNull().default(""),
});
