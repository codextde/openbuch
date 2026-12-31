import type { BasisPoints, Cents, LohnartBasis, LohnIntervall } from "@haben/core";
import { bigint, boolean, date, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

/* Bezüge und Abzüge, eigene Lohnarten und Vorträge (drizzle-openbuch/lohn-meldungen_0002_bezuege.sql) */

const zeiten = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const lohnarten = pgTable("openbuch_lohnarten", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  basis: text("basis").$type<LohnartBasis>().notNull(),
  stundenProzent: integer("stunden_prozent"),
  grundlage: text("grundlage").notNull().default(""),
  archiviert: boolean("archiviert").notNull().default(false),
  ...zeiten,
});

export const lohnangaben = pgTable("openbuch_lohnangaben", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  lohnart: text("lohnart").notNull(),
  bezeichnung: text("bezeichnung").notNull().default(""),
  von: date("von", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  intervall: text("intervall").$type<LohnIntervall>().notNull(),
  menge: bigint("menge", { mode: "number" }),
  satz: bigint("satz", { mode: "number" }).$type<Cents>(),
  betrag: bigint("betrag", { mode: "number" }).$type<Cents>(),
  /** Von Hand als unpfändbar gekennzeichnet (§§ 850a, 851 ZPO) */
  unpfaendbar: boolean("unpfaendbar").notNull().default(false),
  ...zeiten,
});

/** Beträge seit Jahresbeginn; ein früherer Arbeitgeber hat nur den Arbeitslohn */
export interface VortragWerte {
  /** Zeile 3 der Lohnsteuerbescheinigung */
  arbeitslohn: Cents;
  lohnsteuer?: Cents;
  soli?: Cents;
  kirchensteuer?: Cents;
  mehrjaehrig?: Cents;
  rvArbeitgeber?: Cents;
  rvArbeitnehmer?: Cents;
  kvArbeitnehmer?: Cents;
  pvArbeitnehmer?: Cents;
  avArbeitnehmer?: Cents;
  /** Basisbeiträge zur privaten Kranken- und Pflegeversicherung */
  pkvBasis?: Cents;
  /** Davon Einmalzahlungen */
  einmalig?: Cents;
  /** Beitragspflichtiges Entgelt je Grenze und die Sozialversicherungstage */
  svTage?: number;
  svKv?: Cents;
  svPv?: Cents;
  svRvAv?: Cents;
  /** Zusatzbeitrag im letzten Monat, für die Märzklausel */
  zusatzbeitrag?: BasisPoints;
  /** Entgelt zur Unfallversicherung und Arbeitsstunden in Hundertsteln, für die UV-Jahresmeldung */
  uvEntgelt?: Cents;
  uvStunden?: number;
  /** Betriebsrente: steuerfrei nach § 3 Nr. 63 EStG, gefördert nach § 100 EStG mit Förderbetrag, davon beitragsfrei */
  bavNr63?: Cents;
  bavGefoerdert?: Cents;
  bavFoerderbetrag?: Cents;
  bavSvFrei?: Cents;
  /** Genommener Urlaub und Resturlaub aus dem Vorjahr in Zehnteltagen */
  urlaubGenommen?: number;
  resturlaub?: number;
}

/** Bisheriges Programm, frühere Arbeitgeber im Jahr des Eintritts und Lohn bei anderen nach dem Austritt (R 39b.6 Abs. 3 LStR) */
export const VORTRAG_ARTEN = ["system", "vorarbeitgeber", "nach_austritt"] as const;
export type VortragArt = (typeof VORTRAG_ARTEN)[number];

export const lohnVortraege = pgTable(
  "openbuch_lohn_vortraege",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    jahr: integer("jahr").notNull(),
    art: text("art").$type<VortragArt>().notNull(),
    bisMonat: integer("bis_monat"),
    bescheinigung: text("bescheinigung").$type<"gemeinsam" | "getrennt">().notNull().default("gemeinsam"),
    werte: jsonb("werte").$type<VortragWerte>().notNull(),
    ...zeiten,
  },
  (t) => [unique().on(t.employeeId, t.jahr, t.art)],
);
