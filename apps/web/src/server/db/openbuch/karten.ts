import type { Cents } from "@haben/core";
import { type KartenBuchung, LESARTEN, type Lesart, type Richtung } from "@haben/import";
import { sql } from "drizzle-orm";
import { bigint, boolean, date, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { documents } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/karten-anbieter_*.sql */

const cent = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const zeit = (name: string) => timestamp(name, { withTimezone: true });

export const kartenKonten = pgTable(
  "openbuch_karten_konten",
  {
    anbieter: text("anbieter").notNull(),
    konto: text("konto").notNull(),
    lesarten: text("lesarten")
      .array()
      .$type<Lesart[]>()
      .notNull()
      .default([...LESARTEN]),
    saldo: cent("saldo"),
    saldoAm: zeit("saldo_am"),
    erstesGuthaben: cent("erstes_guthaben"),
    erstesAm: zeit("erstes_am"),
    ersterTag: date("erster_tag", { mode: "string" }),
    anfangTag: date("anfang_tag", { mode: "string" }),
    anfangBetrag: cent("anfang_betrag"),
    belegeBis: zeit("belege_bis"),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.anbieter, t.konto] })],
);

export const anbieterBelege = pgTable(
  "openbuch_anbieter_belege",
  {
    anbieter: text("anbieter").notNull(),
    dateiId: text("datei_id").notNull(),
    buchungId: text("buchung_id").notNull(),
    name: text("name").notNull(),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    hinweis: text("hinweis").notNull().default(""),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.anbieter, t.dateiId] })],
);

type ImKonto = ReturnType<KartenBuchung["als"]>;

export const kartenBuchungen = pgTable(
  "openbuch_karten_buchungen",
  {
    anbieter: text("anbieter").notNull(),
    konto: text("konto").notNull(),
    buchungId: text("buchung_id").notNull(),
    stand: text("stand", { enum: ["wartet", "gebucht", "ausgelassen", "davor"] }).notNull(),
    grund: text("grund").notNull().default(""),
    tag: date("tag", { mode: "string" }),
    name: text("name").notNull().default(""),
    genannt: cent("genannt"),
    richtung: smallint("richtung").$type<Richtung>().notNull(),
    umkehrbar: boolean("umkehrbar").notNull(),
    bewegt: cent("bewegt"),
    betrag: cent("betrag"),
    antwort: cent("antwort"),
    vorlaeufig: boolean("vorlaeufig").notNull().default(false),
    lesung: integer("lesung").notNull().default(0),
    raus: jsonb("raus").$type<ImKonto>().notNull(),
    rein: jsonb("rein").$type<ImKonto>().notNull(),
    gesehenAm: zeit("gesehen_am").notNull(),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.anbieter, t.konto, t.buchungId] })],
);

/** Kennung der Bewegung zu einer Buchung: Nach einer Rücknahme ist sie eine andere, damit der Abruf sie neu anlegt */
export const ereignis = (buchungId: string, lesung: number) => (lesung === 0 ? buchungId : `${buchungId}~${lesung}`);
export const ereignisSql = sql<string>`${kartenBuchungen.buchungId} || case when ${kartenBuchungen.lesung} = 0 then '' else '~' || ${kartenBuchungen.lesung} end`;
