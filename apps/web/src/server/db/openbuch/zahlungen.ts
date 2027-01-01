import { type Cents, STEUERWEG_ARTEN } from "@haben/core";
import { bigint, boolean, date, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/* Tabellen zum Bezahlen (drizzle-openbuch/zahlungen_*.sql) */

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const zeitpunkt = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const UEBERWEISUNG_ARTEN = ["frei", "eigen", "beleg", "lohn", "steuer"] as const;
export type UeberweisungArt = (typeof UEBERWEISUNG_ARTEN)[number];

export const ueberweisungen = pgTable("openbuch_ueberweisungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  art: text("art", { enum: ["frei", "eigen", "beleg"] }).notNull(),
  status: text("status", { enum: ["vorbereitet", "erzeugt"] })
    .notNull()
    .default("vorbereitet"),
  empfaenger: text("empfaenger").notNull().default(""),
  iban: text("iban").notNull().default(""),
  bic: text("bic").notNull().default(""),
  betrag: cents("betrag").notNull(),
  zweck: text("zweck").notNull().default(""),
  faellig: date("faellig"),
  notiz: text("notiz").notNull().default(""),
  contactId: uuid("contact_id"),
  documentId: uuid("document_id"),
  /** Worauf der Beleg beim Vorbereiten lautete; null ohne Betrag am Beleg */
  belegBetrag: cents("beleg_betrag"),
  /** Lieferant am Beleg beim Vorbereiten, leer ohne; null bei älteren Zeilen und gebuchten Belegen */
  belegEmpfaenger: text("beleg_empfaenger"),
  vonKontoId: uuid("von_konto_id"),
  nachKontoId: uuid("nach_konto_id"),
  /** Gehört zum Lohn: sieht nur, wer das Recht „Lohn“ hat */
  lohn: boolean("lohn").notNull().default(false),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
  updatedAt: zeitpunkt("updated_at"),
});

/** Jede einzelne Überweisung einer Datei in sepa_transfers, nur anhängen */
export const ueberweisungPosten = pgTable("openbuch_ueberweisung_posten", {
  id: uuid("id").primaryKey().defaultRandom(),
  transferId: uuid("transfer_id").notNull(),
  endToEndId: text("end_to_end_id").notNull(),
  art: text("art", { enum: UEBERWEISUNG_ARTEN }).notNull(),
  ausfuehrung: date("ausfuehrung").notNull(),
  betrag: cents("betrag").notNull(),
  empfaenger: text("empfaenger").notNull(),
  iban: text("iban").notNull(),
  bic: text("bic").notNull().default(""),
  zweck: text("zweck").notNull().default(""),
  notiz: text("notiz").notNull().default(""),
  ueberweisungId: uuid("ueberweisung_id"),
  documentId: uuid("document_id"),
  payslipId: uuid("payslip_id"),
  nachKontoId: uuid("nach_konto_id"),
  steuer: text("steuer"),
  /** Was beim Anlegen auffiel, etwa eine frisch geänderte IBAN; die freigebende Person sieht es noch */
  hinweise: jsonb("hinweise").$type<string[]>().notNull().default([]),
  /** Zahlungen, denen diese gleicht und trotz derer sie hinausgehen soll; Schlüssel wie in der Liste */
  bestaetigt: text("bestaetigt").array().notNull().default([]),
  /** Eine freie Überweisung, die zum Lohn gehört; `art` „lohn“ hat eine Abrechnung */
  lohn: boolean("lohn").notNull().default(false),
  createdAt: zeitpunkt("created_at"),
});

export const ueberweisungVermerke = pgTable("openbuch_ueberweisung_vermerke", {
  id: uuid("id").primaryKey().defaultRandom(),
  endToEndId: text("end_to_end_id").notNull(),
  nichtAusgefuehrt: boolean("nicht_ausgefuehrt").notNull(),
  ausgefuehrt: boolean("ausgefuehrt").notNull().default(false),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

export const ueberweisungsvorlagen = pgTable("openbuch_ueberweisungsvorlagen", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  empfaenger: text("empfaenger").notNull(),
  iban: text("iban").notNull(),
  bic: text("bic").notNull().default(""),
  betrag: cents("betrag"),
  zweck: text("zweck").notNull().default(""),
  contactId: uuid("contact_id"),
  /** Seit wann die IBAN gilt, wenn sie eine andere abgelöst hat */
  ibanSeit: timestamp("iban_seit", { withTimezone: true }),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
  updatedAt: zeitpunkt("updated_at"),
});

export const ibanSperren = pgTable("openbuch_iban_sperren", {
  id: uuid("id").primaryKey().defaultRandom(),
  iban: text("iban").notNull(),
  grund: text("grund").notNull().default(""),
  quelle: text("quelle", { enum: ["eigen", "csv"] }).notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Einstellungen zum Bezahlen je Bankkonto; `id` ist das Bankkonto */
export const zahlungskonten = pgTable("openbuch_zahlungskonten", {
  id: uuid("id").primaryKey(),
  sammelbuchung: boolean("sammelbuchung").notNull().default(false),
  updatedAt: zeitpunkt("updated_at"),
});

/** Zahlungsweg je Steuer; ohne Zeile Lastschrift */
export const steuerwege = pgTable("openbuch_steuerwege", {
  id: uuid("id").primaryKey().defaultRandom(),
  steuer: text("steuer", { enum: STEUERWEG_ARTEN }).notNull(),
  ueberweisung: boolean("ueberweisung").notNull(),
  /** Gilt für alles, was ab diesem Tag fällig wird */
  ab: date("ab").notNull(),
  empfaenger: text("empfaenger").notNull().default(""),
  iban: text("iban").notNull().default(""),
  /** Steuernummer bzw. Kassenzeichen der Gemeinde */
  kennung: text("kennung").notNull().default(""),
  betrag: cents("betrag").notNull().default(0),
  soli: cents("soli").notNull().default(0),
  kist: cents("kist").notNull().default(0),
  ibanSeit: timestamp("iban_seit", { withTimezone: true }),
  updatedBy: text("updated_by").notNull(),
  updatedAt: zeitpunkt("updated_at"),
});

/** „Als überwiesen vermerkt“, nur anhängen; der letzte Eintrag je Schlüssel gilt */
export const zahlungErledigt = pgTable("openbuch_zahlung_erledigt", {
  id: uuid("id").primaryKey().defaultRandom(),
  schluessel: text("schluessel").notNull(),
  erledigt: boolean("erledigt").notNull(),
  titel: text("titel").notNull(),
  untertitel: text("untertitel").notNull(),
  betrag: cents("betrag").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Zwei Zahlungen, die gleich aussehen und laut einer Person verschieden sind; Schlüssel wie in der Liste, der kleinere zuerst */
export const zahlungVerschieden = pgTable(
  "openbuch_zahlung_verschieden",
  { eine: text("eine").notNull(), andere: text("andere").notNull(), createdBy: text("created_by").notNull(), createdAt: zeitpunkt("created_at") },
  (t) => [primaryKey({ columns: [t.eine, t.andere] })],
);
