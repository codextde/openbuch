import type { Cents, KassenSteuer, KassenVorgangArt, Millis } from "@haben/core";
import { bigint, boolean, customType, date, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { articles, cashEntries, invoices } from "../schema.ts";
import { tageseinnahmen } from "./kasse.ts";

/* Ladenkasse mit TSE; angelegt in drizzle-openbuch/kasse_0001_ladenkasse.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const tag = (name: string) => date(name, { mode: "string" });
const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();
const zahl = (name: string) => bigint(name, { mode: "number" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const angelegt = () => zeit("created_at").notNull().defaultNow();

export const TSE_ARTEN = ["fiskaly", "epson"] as const;
export type TseArt = (typeof TSE_ARTEN)[number];

/** Angaben der TSE ohne Geheimnis: bei fiskaly die Kennung der TSS, bei Epson Adresse und Name im Drucker */
export type TseAngaben = { tssId: string } | { host: string; port: number; geraet: string };

export const ladenkasseTse = pgTable("openbuch_ladenkasse_tse", {
  id: uuid("id").primaryKey().defaultRandom(),
  art: text("art", { enum: TSE_ARTEN }).notNull(),
  name: text("name").notNull(),
  umgebung: text("umgebung", { enum: ["test", "echt"] }),
  stand: text("stand", { enum: ["angelegt", "bereit", "ausgemustert"] })
    .notNull()
    .default("angelegt"),
  angaben: jsonb("angaben").$type<TseAngaben>().notNull(),
  ciphertext: bytea("ciphertext").notNull(),
  /** SHA-256 des öffentlichen Schlüssels, 64 Zeichen */
  seriennummer: text("seriennummer").unique(),
  schluessel: text("schluessel"),
  algorithmus: text("algorithmus"),
  zeitformat: text("zeitformat"),
  zertifikat: text("zertifikat").notNull().default(""),
  zertifikatBis: tag("zertifikat_bis"),
  /** Zertifizierungs-ID des BSI, `NNNN-JJJJ` */
  bsiId: text("bsi_id").notNull().default(""),
  inBetriebAm: tag("in_betrieb_am"),
  geprueftAm: zeit("geprueft_am"),
  fehler: text("fehler").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export type Pruefanlass = "kasse" | "wechsel" | "zugang";

/** Jeder Versuch, eine TSE für eine Kasse signieren zu lassen, bevor diese damit verkauft */
export const ladenkasseTsePruefungen = pgTable("openbuch_ladenkasse_tse_pruefungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  /** Seriennummer der Kasse */
  kasse: text("kasse").notNull(),
  anlass: text("anlass").$type<Pruefanlass>().notNull(),
  gelungen: boolean("gelungen").notNull(),
  fehler: text("fehler").notNull().default(""),
  zeitpunkt: zeit("zeitpunkt").notNull(),
  transaktion: zahl("transaktion"),
  zaehler: zahl("zaehler"),
  zeit: zeit("zeit"),
  signatur: text("signatur"),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkassen = pgTable("openbuch_ladenkassen", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  seriennummer: text("seriennummer").notNull().unique(),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  /** Kennung der Kasse bei ihrer TSE */
  tseKennung: uuid("tse_kennung").notNull(),
  fusszeile: text("fusszeile").notNull().default(""),
  kartenanbieter: text("kartenanbieter").notNull().default("Karte"),
  art: text("art", { enum: ["pc", "tablet"] }).notNull(),
  geraet: text("geraet").notNull().default(""),
  angeschafftAm: tag("angeschafft_am"),
  /** Tag des ersten Verkaufs */
  inBetriebAm: tag("in_betrieb_am"),
  ausserBetriebAm: tag("ausser_betrieb_am"),
  ausserBetriebGrund: text("ausser_betrieb_grund").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

/** Firma, Kasse und TSE, wie sie für einen Kassentag gelten (DSFinV-K, Tz. 3.2) */
export interface KassenStammdaten {
  firma: { name: string; strasse: string; plz: string; ort: string; land: string; steuernummer: string; ustId: string };
  kasse: { name: string; seriennummer: string; fusszeile: string; geraet: string };
  software: { name: string; version: string };
  kleinunternehmer: boolean;
}

export const ladenkasseTage = pgTable("openbuch_ladenkasse_tage", {
  id: uuid("id").primaryKey().defaultRandom(),
  kasseId: uuid("kasse_id")
    .notNull()
    .references(() => ladenkassen.id),
  zNummer: integer("z_nummer").notNull(),
  tag: tag("tag").notNull(),
  begonnenAm: zeit("begonnen_am").notNull(),
  anfangsbestand: cents("anfangsbestand").notNull(),
  stammdaten: jsonb("stammdaten").$type<KassenStammdaten>().notNull(),
  createdAt: angelegt(),
});

export const ladenkasseAbschluesse = pgTable("openbuch_ladenkasse_abschluesse", {
  tagId: uuid("tag_id")
    .primaryKey()
    .references(() => ladenkasseTage.id),
  erstelltAm: zeit("erstellt_am").notNull(),
  erster: integer("erster"),
  letzter: integer("letzter"),
  bestand: cents("bestand").notNull(),
  gezaehlt: cents("gezaehlt"),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseVorgaenge = pgTable("openbuch_ladenkasse_vorgaenge", {
  /** Kennung vom Bildschirm */
  id: uuid("id").primaryKey(),
  kasseId: uuid("kasse_id")
    .notNull()
    .references(() => ladenkassen.id),
  tagId: uuid("tag_id")
    .notNull()
    .references(() => ladenkasseTage.id),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  /** Kennung des Vorgangs bei der TSE, vom Server */
  tseKennung: uuid("tse_kennung").notNull().unique().defaultRandom(),
  nummer: integer("nummer").notNull(),
  art: text("art").$type<KassenVorgangArt>().notNull(),
  begonnenAm: zeit("begonnen_am").notNull(),
  bedienerId: text("bediener_id").notNull(),
  bediener: text("bediener").notNull(),
  storniertId: uuid("storniert_id").unique(),
  rechnungId: uuid("rechnung_id").references(() => invoices.id),
  notiz: text("notiz").notNull().default(""),
  createdAt: angelegt(),
});

export const ladenkasseTseSchritte = pgTable("openbuch_ladenkasse_tse_schritte", {
  id: uuid("id").primaryKey().defaultRandom(),
  vorgangId: uuid("vorgang_id")
    .notNull()
    .references(() => ladenkasseVorgaenge.id),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  /** Kennung der Transaktion bei der TSE; ist eine dort verbraucht, bekommt der Vorgang eine neue */
  kennung: uuid("kennung").notNull(),
  schritt: text("schritt", { enum: ["start", "ende"] }).notNull(),
  gelungen: boolean("gelungen").notNull(),
  /** Die TSE lief, nahm aber die Anfrage nicht an: kein Ausfall */
  abgelehnt: boolean("abgelehnt").notNull().default(false),
  /** Diese Transaktion endet nicht mehr mit unserer Signatur */
  verbraucht: boolean("verbraucht").notNull().default(false),
  begonnenAm: zeit("begonnen_am").notNull(),
  beendetAm: zeit("beendet_am").notNull(),
  transaktion: zahl("transaktion"),
  /** Zeit, die die TSE signiert hat */
  zeit: zeit("zeit"),
  startzeit: zeit("startzeit"),
  zaehler: zahl("zaehler"),
  signatur: text("signatur"),
  vorgangsdaten: text("vorgangsdaten"),
  fehler: text("fehler").notNull().default(""),
  antwort: jsonb("antwort"),
  createdAt: angelegt(),
});

export const GV_TYPEN = ["Umsatz", "Privateinlage", "Privatentnahme", "Geldtransit", "DifferenzSollIst", "Forderungsaufloesung", "Auszahlung"] as const;
export type GvTyp = (typeof GV_TYPEN)[number];

export const ladenkassePositionen = pgTable("openbuch_ladenkasse_positionen", {
  id: uuid("id").primaryKey(),
  vorgangId: uuid("vorgang_id")
    .notNull()
    .references(() => ladenkasseVorgaenge.id),
  zeile: integer("zeile").notNull(),
  gvTyp: text("gv_typ", { enum: GV_TYPEN }).notNull(),
  /** Unterteilung für Kassenbewegungen, etwa „Geld zur Bank“ */
  gvName: text("gv_name").notNull().default(""),
  artikelId: uuid("artikel_id"),
  artikelnummer: text("artikelnummer").notNull().default(""),
  gtin: text("gtin").notNull().default(""),
  text: text("text").notNull(),
  einheit: text("einheit").notNull(),
  menge: zahl("menge").$type<Millis>().notNull(),
  einzelpreis: cents("einzelpreis").notNull(),
  betrag: cents("betrag").notNull(),
  steuer: text("steuer").$type<KassenSteuer>().notNull(),
  erfasstAm: zeit("erfasst_am").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseStreichungen = pgTable("openbuch_ladenkasse_streichungen", {
  positionId: uuid("position_id")
    .primaryKey()
    .references(() => ladenkassePositionen.id),
  gestrichenAm: zeit("gestrichen_am").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export interface KassenZahlung {
  art: "Bar" | "Unbar";
  /** Name auf dem Beleg, etwa „Bar“ oder „Karte“ */
  name: string;
  betrag: Cents;
}

export const ladenkasseZahlversuche = pgTable("openbuch_ladenkasse_zahlversuche", {
  vorgangId: uuid("vorgang_id")
    .primaryKey()
    .references(() => ladenkasseVorgaenge.id),
  ergebnis: text("ergebnis", { enum: ["beleg", "abbruch"] }).notNull(),
  summe: cents("summe").notNull(),
  gegeben: cents("gegeben"),
  zahlungen: jsonb("zahlungen").$type<KassenZahlung[]>().notNull(),
  /** Warum eine Kartenzahlung nicht über das verbundene Gerät lief */
  ohneGeraet: text("ohne_geraet").notNull().default(""),
  vorgangsdaten: text("vorgangsdaten").notNull(),
  beendetAm: zeit("beendet_am").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseAusfaelle = pgTable("openbuch_ladenkasse_ausfaelle", {
  id: uuid("id").primaryKey().defaultRandom(),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  schrittId: uuid("schritt_id")
    .notNull()
    .unique()
    .references(() => ladenkasseTseSchritte.id),
  beginn: zeit("beginn").notNull(),
  grund: text("grund").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseAusfallEnden = pgTable("openbuch_ladenkasse_ausfall_enden", {
  ausfallId: uuid("ausfall_id")
    .primaryKey()
    .references(() => ladenkasseAusfaelle.id),
  schrittId: uuid("schritt_id")
    .notNull()
    .references(() => ladenkasseTseSchritte.id),
  ende: zeit("ende").notNull(),
  createdAt: angelegt(),
});

/** Beendete Ausfälle, auf die der Inhaber nicht mehr hingewiesen werden muss */
export const ladenkasseAusfallGesehen = pgTable("openbuch_ladenkasse_ausfall_gesehen", {
  ausfallId: uuid("ausfall_id")
    .primaryKey()
    .references(() => ladenkasseAusfaelle.id),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseBons = pgTable("openbuch_ladenkasse_bons", {
  vorgangId: uuid("vorgang_id")
    .primaryKey()
    .references(() => ladenkasseVorgaenge.id),
  ergebnis: text("ergebnis", { enum: ["beleg", "abbruch"] }).notNull(),
  beendetAm: zeit("beendet_am").notNull(),
  summe: cents("summe").notNull(),
  gegeben: cents("gegeben"),
  vorgangsdaten: text("vorgangsdaten").notNull(),
  schrittId: uuid("schritt_id")
    .unique()
    .references(() => ladenkasseTseSchritte.id),
  ausfallId: uuid("ausfall_id").references(() => ladenkasseAusfaelle.id),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseBonSteuern = pgTable(
  "openbuch_ladenkasse_bon_steuern",
  {
    vorgangId: uuid("vorgang_id")
      .notNull()
      .references(() => ladenkasseBons.vorgangId),
    steuer: text("steuer").$type<KassenSteuer>().notNull(),
    brutto: cents("brutto").notNull(),
    netto: cents("netto").notNull(),
    ust: cents("ust").notNull(),
  },
  (t) => [primaryKey({ columns: [t.vorgangId, t.steuer] })],
);

export const ladenkasseBonZahlungen = pgTable(
  "openbuch_ladenkasse_bon_zahlungen",
  {
    vorgangId: uuid("vorgang_id")
      .notNull()
      .references(() => ladenkasseBons.vorgangId),
    zeile: integer("zeile").notNull(),
    art: text("art", { enum: ["Bar", "Unbar"] }).notNull(),
    name: text("name").notNull(),
    betrag: cents("betrag").notNull(),
  },
  (t) => [primaryKey({ columns: [t.vorgangId, t.zeile] })],
);

export const ladenkasseBuchungen = pgTable("openbuch_ladenkasse_buchungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  tagId: uuid("tag_id").references(() => ladenkasseAbschluesse.tagId),
  vorgangId: uuid("vorgang_id").references(() => ladenkasseBons.vorgangId),
  tageseinnahmeId: uuid("tageseinnahme_id").references(() => tageseinnahmen.id),
  cashEntryId: uuid("cash_entry_id").references(() => cashEntries.id),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

/** Bargeld aus der Zeit vor der Ladenkasse, das erst danach ins Kassenbuch kam, und warum */
export const ladenkasseNachtraege = pgTable("openbuch_ladenkasse_nachtraege", {
  cashEntryId: uuid("cash_entry_id")
    .primaryKey()
    .references(() => cashEntries.id),
  grund: text("grund").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseSicherungen = pgTable("openbuch_ladenkasse_sicherungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  tseId: uuid("tse_id")
    .notNull()
    .references(() => ladenkasseTse.id),
  filename: text("filename").notNull(),
  sha256: text("sha256").notNull(),
  size: zahl("size").notNull(),
  /** Signaturzähler der ersten und letzten Aufzeichnung darin */
  von: zahl("von").notNull(),
  bis: zahl("bis").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

export const ladenkasseMitteilungen = pgTable("openbuch_ladenkasse_mitteilungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  kasseId: uuid("kasse_id")
    .notNull()
    .references(() => ladenkassen.id),
  anlass: text("anlass", { enum: ["inbetriebnahme", "aenderung", "ausserbetriebnahme"] }).notNull(),
  mitgeteiltAm: tag("mitgeteilt_am").notNull(),
  angaben: jsonb("angaben").$type<{ label: string; wert: string }[]>().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: angelegt(),
});

/** Eine Zeile, solange eine Firma von vor der Ladenkasse nie gefragt war, ob sie im Menü stehen soll */
export const ladenkasseMenue = pgTable("openbuch_ladenkasse_menue", { id: smallint("id").primaryKey().default(1), createdAt: angelegt() });

export const ladenkasseTasten = pgTable("openbuch_ladenkasse_tasten", {
  articleId: uuid("article_id")
    .primaryKey()
    .references(() => articles.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  createdAt: angelegt(),
});
