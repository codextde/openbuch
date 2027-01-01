import type { KartenFrage, Lesart } from "@haben/import";
import { bigint, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { documents } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/karten-anbieter_0001_pleo.sql */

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
