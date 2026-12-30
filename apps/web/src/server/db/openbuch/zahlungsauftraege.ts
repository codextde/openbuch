import type { Cents } from "@haben/core";
import type { Abgleich, Dauerauftragsplan, FintsZahlungsart } from "@haben/import";
import { bigint, boolean, date, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Aufträge über FinTS an die Bank (drizzle-openbuch/zahlungen_0004_senden.sql) */

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();

export const AUFTRAG_STAENDE = [
  "vorbereitet",
  "gesendet",
  "abgleich",
  "tan",
  "angenommen",
  "abgelehnt",
  "unklar",
  "abgebrochen",
  "ausgefuehrt",
  "nicht_ausgefuehrt",
] as const;
export type AuftragStand = (typeof AUFTRAG_STAENDE)[number];

export interface Dauerauftragsangaben {
  empfaenger: string;
  iban: string;
  zweck: string;
  plan: Dauerauftragsplan;
  pain: string;
  descriptor?: string;
  hinweise?: string[];
  /** Nummer bei der Bank; nur beim Löschen */
  auftragsnummer?: string;
  /** Sieht nach Lohn aus: zeigt OpenBuch nur, wer das Recht „Lohn“ hat */
  lohn?: boolean;
}

/** Schalter für das Senden; ohne Zeile aus */
export const zahlungsverkehr = pgTable("openbuch_zahlungsverkehr", {
  id: integer("id").primaryKey().default(1),
  aktiv: boolean("aktiv").notNull().default(false),
  zweitePersonAb: cents("zweite_person_ab"),
  /** Wer die Grenze anheben oder aufheben will; gilt erst mit dem Ja eines zweiten Inhabers */
  antragVon: text("antrag_von"),
  antragAm: timestamp("antrag_am", { withTimezone: true }),
  antragZweitePersonAb: cents("antrag_zweite_person_ab"),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const zahlungsauftraege = pgTable("openbuch_zahlungsauftraege", {
  id: uuid("id").primaryKey().defaultRandom(),
  transferId: uuid("transfer_id"),
  bankAccountId: uuid("bank_account_id").notNull(),
  schluessel: uuid("schluessel").notNull(),
  art: text("art").$type<FintsZahlungsart>().notNull(),
  summe: cents("summe").notNull(),
  anzahl: integer("anzahl").notNull(),
  ausfuehrung: date("ausfuehrung").notNull(),
  ohneAbgleich: boolean("ohne_abgleich").notNull().default(false),
  zweitePerson: boolean("zweite_person").notNull().default(false),
  dauerauftrag: jsonb("dauerauftrag").$type<Dauerauftragsangaben>(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const zahlungsauftragSchritte = pgTable("openbuch_zahlungsauftrag_schritte", {
  id: uuid("id").primaryKey().defaultRandom(),
  auftragId: uuid("auftrag_id").notNull(),
  nr: integer("nr").notNull(),
  stand: text("stand", { enum: AUFTRAG_STAENDE }).notNull(),
  nachricht: text("nachricht", { enum: ["auftrag", "bestaetigung", "freigabe"] }),
  meldung: text("meldung").notNull().default(""),
  antworten: jsonb("antworten").$type<{ code: number; text: string }[]>().notNull().default([]),
  abgleich: jsonb("abgleich").$type<Abgleich>(),
  auftragsnummer: text("auftragsnummer"),
  entkoppelt: boolean("entkoppelt").notNull().default(false),
  /** Beim Senden: der Tag, an dem die Bank ausführt, wenn der Auftrag für einen früheren angelegt war */
  ausfuehrung: date("ausfuehrung"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
