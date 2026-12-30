import type { Cents, Konfession } from "@haben/core";
import { boolean, date, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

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
