import { boolean, customType, date, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/* Direkte Verbindung zu DATEV; angelegt in drizzle-openbuch/datev_0001_verbindung.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const DATEV_UMGEBUNGEN = ["produktion", "sandbox"] as const;
export type DatevUmgebung = (typeof DATEV_UMGEBUNGEN)[number];
export const DATEV_DIENSTE = ["buchungen", "belege"] as const;
export type DatevDienst = (typeof DATEV_DIENSTE)[number];
export const DATEV_STEUER = ["getrennt", "schluessel"] as const;
/** Was jeder Stand heißt, steht in der Migration */
export const UEBERTRAGUNG_STAENDE = [
  ...(["belege", "stapel", "uebergabe", "pruefung"] as const),
  ...(["uebertragen", "bestaetigt", "fehler", "ungewiss", "ersetzt", "doppelt"] as const),
] as const;
export type Uebertragungsstand = (typeof UEBERTRAGUNG_STAENDE)[number];
export const BELEG_STAENDE = ["laeuft", "gesendet", "fehler", "geht_nicht", "erledigt"] as const;

/** Was DATEV zum Mandanten sagt, zuletzt gelesen */
export interface Mandantenpruefung {
  name: string;
  /** Umfang der Dienste, die die Kanzlei freigeschaltet hat; null = nicht gefragt (nur Belege) */
  dienste: { name: string; scopes: string[] }[] | null;
  belegeOnline: boolean;
  jahre: { von: string; bis: string; kontenlaenge: number | null; rahmen: number | null }[];
  endungen: string[];
  belegtypen: { name: string; kategorie: string }[];
}

/** In `ciphertext` steht ein Zugangsgeheimnis (modules/kanzleiversand/datev/konto.ts) */
export const datevVerbindungen = pgTable("openbuch_datev_verbindungen", {
  id: text("id", { enum: DATEV_UMGEBUNGEN }).primaryKey(),
  clientId: text("client_id").notNull(),
  ciphertext: bytea("ciphertext").notNull(),
  dienst: text("dienst", { enum: DATEV_DIENSTE }).notNull().default("buchungen"),
  steuer: text("steuer", { enum: DATEV_STEUER }).notNull().default("getrennt"),
  /** „<Beraternummer>-<Mandantennummer>“; null = nur der Client ist eingetragen */
  mandant: text("mandant"),
  mandantName: text("mandant_name"),
  person: text("person"),
  verbundenAm: zeit("verbunden_am"),
  gueltigBis: zeit("gueltig_bis"),
  entzogenAm: zeit("entzogen_am"),
  letzterFehler: text("letzter_fehler").notNull().default(""),
  geprueftAm: zeit("geprueft_am"),
  pruefung: jsonb("pruefung").$type<Mandantenpruefung>(),
  geaendertAm: zeit("geaendert_am").notNull().defaultNow(),
});

/** Eine Zeile: seit wann OpenBuch auf diesem Server Buch führt */
export const datevInstanz = pgTable("openbuch_datev_instanz", {
  id: boolean("id").primaryKey().default(true),
  /** Kennung von Server und Datenbank */
  instanz: text("instanz").notNull(),
  seit: zeit("seit").notNull(),
});

/** Jede heruntergeladene Datei für die Kanzlei, auch von Mitarbeitern und der Steuerberatung */
export const datevAbrufe = pgTable(
  "openbuch_datev_abrufe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    am: zeit("am").notNull().defaultNow(),
    person: text("person"),
    art: text("art", { enum: ["stapel", "belege"] }).notNull(),
    /** Erster und letzter Tag, beide einschließlich */
    von: date("von", { mode: "string" }).notNull(),
    bis: date("bis", { mode: "string" }).notNull(),
    buchungen: uuid("buchungen").array().notNull().default([]),
  },
  (t) => [index("openbuch_datev_abrufe_zeitraum").on(t.von, t.bis)],
);

export const datevUebertragungen = pgTable(
  "openbuch_datev_uebertragungen",
  {
    /** Geht als Reference-Id mit */
    id: uuid("id").primaryKey().defaultRandom(),
    umgebung: text("umgebung", { enum: DATEV_UMGEBUNGEN }).notNull(),
    mandant: text("mandant").notNull(),
    dienst: text("dienst", { enum: DATEV_DIENSTE }).notNull(),
    art: text("art", { enum: ["monat", "erneut", "belege"] }).notNull(),
    /** Wirtschaftsjahr */
    jahr: integer("jahr").notNull(),
    /** Kalendermonat JJJJ-MM */
    monat: text("monat").notNull(),
    quellen: uuid("quellen").array(),
    status: text("status", { enum: UEBERTRAGUNG_STAENDE }).notNull().default("belege"),
    bestaetigt: boolean("bestaetigt").notNull().default(false),
    buchungen: integer("buchungen").notNull().default(0),
    saetze: integer("saetze"),
    belege: integer("belege").notNull().default(0),
    belegeOffen: integer("belege_offen").notNull().default(0),
    sha256: text("sha256"),
    dateiname: text("dateiname"),
    auftrag: text("auftrag"),
    naechsterLauf: zeit("naechster_lauf").notNull().defaultNow(),
    arbeitetBis: zeit("arbeitet_bis"),
    versuche: integer("versuche").notNull().default(0),
    code: text("code"),
    meldung: text("meldung"),
    hilfe: text("hilfe"),
    erstelltVon: text("erstellt_von").notNull(),
    erstelltAm: zeit("erstellt_am").notNull().defaultNow(),
    uebergebenAm: zeit("uebergeben_am"),
    fertigAm: zeit("fertig_am"),
    nachsehenBis: zeit("nachsehen_bis"),
    fremde: text("fremde").array().notNull().default([]),
    entschiedenVon: text("entschieden_von"),
    entschiedenAm: zeit("entschieden_am"),
    auchBestaetigtAm: zeit("auch_bestaetigt_am"),
  },
  (t) => [index("openbuch_datev_uebertragungen_monat").on(t.umgebung, t.mandant, t.monat, t.erstelltAm)],
);

export const datevStapelbuchungen = pgTable(
  "openbuch_datev_stapelbuchungen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    umgebung: text("umgebung", { enum: DATEV_UMGEBUNGEN }).notNull(),
    mandant: text("mandant").notNull(),
    buchungId: uuid("buchung_id").notNull(),
    /** null = auf anderem Weg übergeben; dann steht in `bestaetigtVon`, wer das vermerkt hat */
    uebertragungId: uuid("uebertragung_id").references(() => datevUebertragungen.id),
    /** Ob der Stapel auf ihr Belegbild verweist; null, solange er nicht gebaut ist */
    mitVerweis: boolean("mit_verweis"),
    bestaetigtVon: text("bestaetigt_von"),
    bestaetigtAm: zeit("bestaetigt_am"),
  },
  (t) => [
    unique("openbuch_datev_stapelbuchungen_einmal").on(t.umgebung, t.mandant, t.buchungId, t.uebertragungId).nullsNotDistinct(),
    index("openbuch_datev_stapelbuchungen_uebertragung").on(t.uebertragungId),
  ],
);

export const datevBelege = pgTable(
  "openbuch_datev_belege",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    umgebung: text("umgebung", { enum: DATEV_UMGEBUNGEN }).notNull(),
    mandant: text("mandant").notNull(),
    art: text("art", { enum: ["rechnung", "beleg", "direktbuchung", "kasse"] }).notNull(),
    quelleId: uuid("quelle_id").notNull(),
    datei: text("datei").notNull(),
    guid: uuid("guid").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: BELEG_STAENDE }).notNull(),
    code: text("code"),
    fehler: text("fehler"),
    hilfe: text("hilfe"),
    versuche: integer("versuche").notNull().default(0),
    uebertragungId: uuid("uebertragung_id").references(() => datevUebertragungen.id),
    gesendetAm: zeit("gesendet_am"),
    bestaetigtVon: text("bestaetigt_von"),
    bestaetigtAm: zeit("bestaetigt_am"),
    geaendertAm: zeit("geaendert_am").notNull().defaultNow(),
  },
  (t) => [
    unique("openbuch_datev_belege_guid").on(t.umgebung, t.mandant, t.guid),
    unique("openbuch_datev_belege_einmal").on(t.umgebung, t.mandant, t.quelleId, t.datei),
  ],
);

export const datevAnfragen = pgTable(
  "openbuch_datev_anfragen",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    umgebung: text("umgebung", { enum: DATEV_UMGEBUNGEN }).notNull(),
    am: zeit("am").notNull().defaultNow(),
    dauerMs: integer("dauer_ms").notNull(),
    methode: text("methode").notNull(),
    adresse: text("adresse").notNull(),
    kopf: jsonb("kopf").$type<Record<string, string>>().notNull(),
    status: integer("status"),
    antwortKopf: jsonb("antwort_kopf").$type<Record<string, string>>().notNull().default({}),
    antwort: text("antwort").notNull().default(""),
  },
  (t) => [index("openbuch_datev_anfragen_am").on(t.am)],
);
