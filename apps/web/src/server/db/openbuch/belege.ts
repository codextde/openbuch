import type { BasisPoints } from "@haben/core";
import type { Befund } from "@haben/dokumente";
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

export const belegAngaben = pgTable("openbuch_beleg_angaben", {
  documentId: uuid("document_id").primaryKey(),
  skontoSatz: smallint("skonto_satz").$type<BasisPoints>(),
  /** Letzter Tag, an dem das Skonto noch gilt */
  skontoBis: date("skonto_bis", { mode: "string" }),
  archiviertAt: zeit("archiviert_at"),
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
