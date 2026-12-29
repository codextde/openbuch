import { type BasisPoints, type Cents, RECURRENCE_KEYS } from "@haben/core";
import type { Befund } from "@haben/dokumente";
import type { AmtlicherBefund } from "@haben/dokumente/amtliche-regeln";
import { boolean, date, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Eigene Tabellen von OpenBuch zu den Belegen (drizzle-openbuch/belege_0001_belege.sql) */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

export const eRechnungPruefungen = pgTable("openbuch_e_rechnung_pruefungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  /** SHA-256 der geprüften Datei; heißt nicht so, weil die Spalte auf keine eigene Datei verweist */
  pruefsumme: text("pruefsumme").notNull(),
  fassung: smallint("fassung").notNull(),
  befunde: jsonb("befunde").$type<Befund[]>().notNull(),
  amtlich: jsonb("amtlich").$type<AmtlicherBefund[]>(),
  /** entfaellt: Für das Format gibt es keine amtlichen Regeln, etwa ZUGFeRD EXTENDED */
  amtlichStand: text("amtlich_stand", { enum: ["offen", "geprueft", "entfaellt", "abgebrochen"] })
    .notNull()
    .default("offen"),
  geprueftAt: zeit("geprueft_at").notNull().defaultNow(),
});

export const belegAnforderungen = pgTable("openbuch_beleg_anforderungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  empfaenger: text("empfaenger").notNull(),
  betreff: text("betreff").notNull(),
  nachricht: text("nachricht").notNull(),
  gesendetAt: zeit("gesendet_at").notNull().defaultNow(),
});

/** Vorsteueranteil am Beleg und je Steuersatz; null folgt den Firmendaten */
export interface Vorsteueranteile {
  beleg: BasisPoints | null;
  saetze: { taxRate: BasisPoints; anteil: BasisPoints }[];
}

export const belegAngaben = pgTable("openbuch_beleg_angaben", {
  documentId: uuid("document_id").primaryKey(),
  skontoSatz: smallint("skonto_satz").$type<BasisPoints>(),
  /** Letzter Tag, an dem das Skonto noch gilt */
  skontoBis: date("skonto_bis", { mode: "string" }),
  archiviertAt: zeit("archiviert_at"),
  /** Anteile vor „Ohne Vorsteuer buchen“ */
  vorsteuerVorher: jsonb("vorsteuer_vorher").$type<Vorsteueranteile>(),
  geaendertAt: zeit("geaendert_at").notNull().defaultNow(),
});

export const belegDateien = pgTable("openbuch_beleg_dateien", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  sha256: text("sha256").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  /** Setzt die Datenbank selbst aus dem Stand des Belegs */
  nachBuchung: boolean("nach_buchung").notNull().default(false),
  hinzugefuegtAt: zeit("hinzugefuegt_at").notNull().defaultNow(),
});

/** Seite einer Ausgangsdatei, ab 1, mit der Drehung im Uhrzeigersinn */
export interface Belegseite {
  seite: number;
  drehung: 0 | 90 | 180 | 270;
}

export const belegSeiten = pgTable("openbuch_beleg_seiten", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentId: uuid("document_id").notNull(),
  quelleSha256: text("quelle_sha256").notNull(),
  quelleFilename: text("quelle_filename").notNull(),
  seiten: jsonb("seiten").$type<Belegseite[]>().notNull(),
  /** SHA-256 der Datei, die daraus entstand; verweist auf keine eigene Datei */
  ergebnis: text("ergebnis").notNull(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});

/** SHA-256 jedes Eigenbelegs, den OpenBuch schrieb */
export const eigenbelege = pgTable("openbuch_eigenbelege", {
  pruefsumme: text("pruefsumme").primaryKey(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});

export const buchungDateien = pgTable("openbuch_buchung_dateien", {
  id: uuid("id").primaryKey().defaultRandom(),
  entryId: uuid("entry_id").notNull(),
  sha256: text("sha256").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  hinzugefuegtAt: zeit("hinzugefuegt_at").notNull().defaultNow(),
});

/** Zusatz an den Dauerbelegen von Haben (`recurringDocuments` in schema.ts) */
export const dauerbelegZusatz = pgTable("recurring_documents", {
  id: uuid("id").primaryKey(),
  gleichBuchen: boolean("openbuch_gleich_buchen").notNull().default(false),
});

/** Was jeder Termin einer Dauereinnahme trägt; Datum und Nummer kommen erst mit dem Termin */
export interface DauereinnahmeAngaben {
  wofuer: string;
  behandlung: "regulaer" | "steuerfrei" | "steuerfrei_vorsteuer" | "nicht_steuerbar" | "kleinunternehmer";
  vorschrift: string;
  betraege: { satz: BasisPoints; brutto: Cents }[];
  ownAccountId: string | null;
}

export const dauereinnahmen = pgTable("openbuch_dauereinnahmen", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Leer: Sammelkontakt */
  kontaktId: uuid("kontakt_id"),
  angaben: jsonb("angaben").$type<DauereinnahmeAngaben>().notNull(),
  recurrence: text("recurrence", { enum: RECURRENCE_KEYS }).notNull(),
  anchorDay: smallint("anchor_day").notNull(),
  nextDate: date("next_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  status: text("status", { enum: ["aktiv", "pausiert", "beendet"] })
    .notNull()
    .default("aktiv"),
  lastError: text("last_error"),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  geaendertAt: zeit("geaendert_at").notNull().defaultNow(),
});

export const dauereinnahmeTermine = pgTable("openbuch_dauereinnahme_termine", {
  id: uuid("id").primaryKey().defaultRandom(),
  dauereinnahmeId: uuid("dauereinnahme_id").notNull(),
  periode: date("periode", { mode: "string" }).notNull(),
  invoiceId: uuid("invoice_id").notNull(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});
