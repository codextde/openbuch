import type { Antwort, Kartenbeleg, KartenBuchung, KartenFrage, Lesart, OffeneProbe, Wartegrund } from "@haben/import";
import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { bankTransactions, documents, importMovements } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/karten-anbieter_*.sql */

export const kartenKonten = pgTable(
  "openbuch_karten_konten",
  {
    anbieter: text("anbieter").notNull(),
    konto: text("konto").notNull(),
    lesart: text("lesart").$type<Lesart>(),
    bestaetigtAm: timestamp("bestaetigt_am", { withTimezone: true }),
    bestaetigtVon: text("bestaetigt_von"),
    frage: jsonb("frage").$type<KartenFrage>(),
    saldo: bigint("saldo", { mode: "number" }),
    saldoAm: timestamp("saldo_am", { withTimezone: true }),
    belegeBis: timestamp("belege_bis", { withTimezone: true }),
    lesartBelegt: boolean("lesart_belegt").notNull().default(false),
    /** Je Art der Buchung (`artSchluessel`) */
    antworten: jsonb("antworten").$type<Record<string, Antwort>>().notNull().default({}),
    proben: jsonb("proben").$type<OffeneProbe[]>().notNull().default([]),
    basis: bigint("basis", { mode: "number" }),
    basisAm: timestamp("basis_am", { withTimezone: true }),
    ersterTag: date("erster_tag", { mode: "string" }),
    anfangTag: date("anfang_tag", { mode: "string" }),
    anfangBetrag: bigint("anfang_betrag", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.anbieter, t.dateiId] })],
);

type ImKonto = ReturnType<KartenBuchung["als"]>;

/** Jede gelesene Buchung mit dem Beleg für ihre Richtung oder dem, was ihr fehlt */
export const kartenBuchungen = pgTable(
  "openbuch_karten_buchungen",
  {
    anbieter: text("anbieter").notNull(),
    konto: text("konto").notNull(),
    buchungId: text("buchung_id").notNull(),
    stand: text("stand", { enum: ["gebucht", "wartet", "ausgelassen"] }).notNull(),
    beleg: text("beleg").$type<Kartenbeleg>(),
    braucht: text("braucht").$type<Wartegrund>(),
    grund: text("grund").notNull().default(""),
    tag: date("tag", { mode: "string" }),
    name: text("name").notNull().default(""),
    art: text("art").notNull(),
    genannt: bigint("genannt", { mode: "number" }),
    unterschied: bigint("unterschied", { mode: "number" }),
    raus: jsonb("raus").$type<ImKonto>().notNull(),
    rein: jsonb("rein").$type<ImKonto>().notNull(),
    antwort: smallint("antwort").$type<Antwort>(),
    gesehenAm: timestamp("gesehen_am", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.anbieter, t.konto, t.buchungId] })],
);

/** Umsätze, die nach einer geänderten Antwort an die Stelle eines verrechneten traten; der jüngste je Bewegung gilt */
export const kartenGedreht = pgTable(
  "openbuch_karten_gedreht",
  {
    transactionId: uuid("transaction_id")
      .primaryKey()
      .references(() => bankTransactions.id),
    movementId: uuid("movement_id")
      .notNull()
      .references(() => importMovements.id),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("openbuch_karten_gedreht_bewegung").on(t.movementId, t.createdAt)],
);

/** Für Abfragen auf `import_movements`: der Umsatz, der für die Bewegung gerade gilt */
export const geltenderUmsatzSql = sql<string>`coalesce(
  (select g.transaction_id from openbuch_karten_gedreht g where g.movement_id = ${importMovements}.id order by g.created_at desc limit 1),
  ${importMovements}.transaction_id)`;
