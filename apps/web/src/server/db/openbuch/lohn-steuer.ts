import type { Cents, Fehlzeit, Konfession } from "@haben/core";
import type { ElstamHinweis, ElstamListenperson } from "@haben/elster";
import { boolean, customType, date, integer, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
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
  /** Abgeholte Liste, aus der der Eintrag stammt; fehlt bei einem Eintrag von Hand */
  liste?: string;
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

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/* ELStAM über ERiC (drizzle-openbuch/lohn-schluss_0002_elstam_eric.sql) */

export const elstamSendungen = pgTable("openbuch_elstam_sendungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  art: text("art", { enum: ["anmeldung", "abmeldung"] }).notNull(),
  datum: date("datum", { mode: "string" }).notNull(),
  /** Referenzdatum der Anmeldung oder letzter Tag der Beschäftigung */
  gueltigAb: date("gueltig_ab", { mode: "string" }).notNull(),
  angaben: jsonb("angaben").$type<ElstamAngaben>().notNull(),
  kind: text("kind", { enum: ["validate", "test", "send"] }).notNull(),
  ok: boolean("ok").notNull(),
  code: integer("code").notNull(),
  message: text("message").notNull(),
  transferTicket: text("transfer_ticket"),
  requestXml: text("request_xml").notNull(),
  responseXml: text("response_xml").notNull(),
  serverResponseXml: text("server_response_xml").notNull(),
  protocolPdf: bytea("protocol_pdf"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const elstamListen = pgTable("openbuch_elstam_listen", {
  id: uuid("id").primaryKey().defaultRandom(),
  bereitstellungId: text("bereitstellung_id").notNull().unique(),
  test: boolean("test").notNull(),
  art: text("art").notNull(),
  laufendeNummer: text("laufende_nummer").notNull(),
  anzahlTeillisten: integer("anzahl_teillisten").notNull(),
  transferTicket: text("transfer_ticket").notNull(),
  hinweise: jsonb("hinweise").$type<ElstamHinweis[]>().notNull(),
  /** Steuer-IDs, zu denen es hier niemanden gibt */
  unbekannt: text("unbekannt").array().notNull().default([]),
  /** Warum sich die Liste nicht lesen ließ */
  fehler: text("fehler"),
  xml: text("xml").notNull(),
  /** Tag der Abholung */
  datum: date("datum", { mode: "string" }).notNull(),
  bestaetigtAm: timestamp("bestaetigt_am", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const elstamErgebnisse = pgTable(
  "openbuch_elstam_ergebnisse",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listeId: uuid("liste_id")
      .notNull()
      .references(() => elstamListen.id),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    inhalt: jsonb("inhalt").$type<Omit<ElstamListenperson, "idnr">>().notNull(),
    /** Merkmale übernommen oder Hinweise gelesen */
    erledigtAm: timestamp("erledigt_am", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.listeId, t.employeeId)],
);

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
