import { boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Empfehlung, EmpfehlungSteuer, EmpfehlungZeitraum, Seite, Zusammenarbeit } from "../../../openbuch/austausch/begriffe.ts";

/** Rückfrage zwischen Firma und Steuerberatung (drizzle-openbuch/rechte_0002_steuerberatung.sql) */
export const openbuchRueckfragen = pgTable("openbuch_rueckfragen", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Wer fragt; die andere Seite antwortet */
  seite: text("seite").$type<Seite>().notNull(),
  documentId: uuid("document_id"),
  transactionId: uuid("transaction_id"),
  invoiceId: uuid("invoice_id"),
  /** Worum es geht, als Text; bleibt, wenn der Beleg gelöscht ist */
  bezug: text("bezug").notNull().default(""),
  erstelltVon: text("erstellt_von"),
  erstelltAt: timestamp("erstellt_at", { withTimezone: true }).notNull().defaultNow(),
  erledigtAt: timestamp("erledigt_at", { withTimezone: true }),
});

export const openbuchRueckfrageNachrichten = pgTable("openbuch_rueckfrage_nachrichten", {
  id: uuid("id").primaryKey().defaultRandom(),
  rueckfrageId: uuid("rueckfrage_id").notNull(),
  seite: text("seite").$type<Seite>().notNull(),
  von: text("von").notNull(),
  name: text("name").notNull(),
  text: text("text").notNull(),
  erstelltAt: timestamp("erstellt_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Einstellungen › Meine Steuerberatung, eine Zeile */
export const openbuchKanzlei = pgTable("openbuch_kanzlei", {
  id: integer("id").primaryKey().default(1),
  zusammenarbeit: text("zusammenarbeit").$type<Zusammenarbeit>().notNull().default("offen"),
  kanzlei: text("kanzlei").notNull().default(""),
  ansprechpartner: text("ansprechpartner").notNull().default(""),
  strasse: text("strasse").notNull().default(""),
  plz: text("plz").notNull().default(""),
  ort: text("ort").notNull().default(""),
  telefon: text("telefon").notNull().default(""),
  email: text("email").notNull().default(""),
  website: text("website").notNull().default(""),
  empfehlung: text("empfehlung").$type<Empfehlung>(),
  empfehlungZeitraum: text("empfehlung_zeitraum").$type<EmpfehlungZeitraum>(),
  empfehlungSteuer: text("empfehlung_steuer").$type<EmpfehlungSteuer>(),
  empfehlungNotiz: text("empfehlung_notiz").notNull().default(""),
  empfehlungAt: timestamp("empfehlung_at", { withTimezone: true }),
});

/** E-Mails zu neuen Fragen und Dateien je Person; `id` ist das Konto */
export const openbuchAustauschMails = pgTable("openbuch_austausch_mails", {
  id: text("id").primaryKey(),
  an: boolean("an").notNull().default(true),
  ausstehend: boolean("ausstehend").notNull().default(false),
  zuletztAt: timestamp("zuletzt_at", { withTimezone: true }),
});

/** Dateiaustausch (drizzle-openbuch/rechte_0006_austausch_dateien.sql) */
export const openbuchAustauschDateien = pgTable("openbuch_austausch_dateien", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Wer sie abgelegt hat */
  seite: text("seite").$type<Seite>().notNull(),
  sha256: text("sha256").notNull(),
  filename: text("filename").notNull(),
  size: integer("size").notNull(),
  ordner: text("ordner").notNull().default(""),
  notiz: text("notiz").notNull().default(""),
  von: text("von").notNull(),
  name: text("name").notNull(),
  hochgeladenAt: timestamp("hochgeladen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Wann die andere Seite sie zum ersten Mal geöffnet hat; bis dahin ist sie dort neu */
  geoeffnetAt: timestamp("geoeffnet_at", { withTimezone: true }),
});
