import type { Cents, Fehlzeit, Konfession } from "@haben/core";
import { boolean, date, integer, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees, payslips } from "../schema.ts";

/* ELStAM und Lohnsteuer-Jahresausgleich (drizzle-openbuch/lohn-steuer_0001_lohnsteuer.sql) */

/** Abgerufene Merkmale; Beträge im Monat, wo nichts anderes steht */
export interface ElstamWerte {
  steuerklasse: number;
  faktor: number;
  kinderfreibetraege: number;
  konfession: Konfession | null;
  freibetrag: Cents;
  freibetragJahr: Cents;
  hinzurechnung: Cents;
  hinzurechnungJahr: Cents;
  /** Beiträge zur privaten Versicherung, seit 2026 Teil der ELStAM (§ 39 Abs. 4 Nr. 4 EStG); fehlen bei gesetzlich Versicherten */
  pkvBasisbeitrag?: Cents;
  pkvBeitragKv?: Cents;
  pkvBeitragPv?: Cents;
}

export interface ElstamAngaben {
  hauptarbeitgeber?: boolean;
  /** Gewünschter Freibetrag im Jahr beim Nebenarbeitgeber */
  freibetrag?: Cents;
  werte?: ElstamWerte;
}

export const elstamVorgaenge = pgTable("openbuch_elstam", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Ohne Person: monatliche Abfrage der Änderungen */
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
  art: text("art", { enum: ["anmeldung", "abruf", "abmeldung", "monatsabfrage"] }).notNull(),
  /** Tag in Mein ELSTER */
  datum: date("datum", { mode: "string" }).notNull(),
  /** Referenzdatum der Anmeldung, Beginn der Merkmale, letzter Tag der Beschäftigung oder Erster des abgefragten Monats */
  gueltigAb: date("gueltig_ab", { mode: "string" }).notNull(),
  angaben: jsonb("angaben").$type<ElstamAngaben>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jahresausgleiche = pgTable(
  "openbuch_jahresausgleich",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    jahr: smallint("jahr").notNull(),
    durchfuehren: boolean("durchfuehren").notNull(),
    grund: text("grund").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.employeeId, t.jahr)],
);

/** Womit eine Abrechnung festgeschrieben ist (drizzle-openbuch/lohn-steuer_0006_nach_pruefung.sql); `id` ist die der Abrechnung */
export const lohnGrundlagen = pgTable("openbuch_lohn_grundlagen", {
  id: uuid("id")
    .primaryKey()
    .references(() => payslips.id),
  /** Zeiten ohne Lohn vom 1. Januar bis zum Ende des Monats */
  fehlzeiten: jsonb("fehlzeiten").$type<Fehlzeit[]>().notNull(),
  /** Nur für diesen Monat eingetragenes Entgelt */
  entgelt: integer("entgelt").$type<Cents>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Neuer Wert abzüglich des alten */
export interface KorrekturDifferenz {
  brutto: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  svArbeitnehmer: Cents;
  svArbeitgeber: Cents;
  netto: Cents;
  auszahlung: Cents;
}

export const VERRECHNUNGSWEGE = ["naechster_lohn", "getrennt", "offen"] as const;
export type Verrechnungsweg = (typeof VERRECHNUNGSWEGE)[number];

/** drizzle-openbuch/lohn-steuer_0002_korrekturen.sql */
export const lohnKorrekturen = pgTable("openbuch_lohn_korrekturen", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  jahr: smallint("jahr").notNull(),
  monat: smallint("monat").notNull(),
  altPayslipId: uuid("alt_payslip_id")
    .notNull()
    .references(() => payslips.id),
  /** Null: bewusst so gelassen */
  neuPayslipId: uuid("neu_payslip_id")
    .unique()
    .references(() => payslips.id),
  grund: text("grund").notNull(),
  verrechnung: text("verrechnung", { enum: VERRECHNUNGSWEGE }),
  verrechnenAb: date("verrechnen_ab", { mode: "string" }),
  differenz: jsonb("differenz").$type<KorrekturDifferenz>().notNull(),
  datum: date("datum", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
