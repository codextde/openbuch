import { bigint, customType, date, index, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { contacts, documents } from "../schema.ts";

/* Einkäufe bei Amazon Business; angelegt in drizzle-openbuch/firmen_0004_amazon_einkauf.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const EINKAUF_STAENDE = ["offen", "angefordert", "uebernommen", "vorhanden", "fehlt"] as const;

export const amazonEinkauf = pgTable(
  "openbuch_amazon_einkauf",
  {
    id: smallint("id").primaryKey().default(1),
    /** Client-ID, Client-Secret und Refresh-Token; null: getrennt, die Einkäufe bleiben */
    ciphertext: bytea("ciphertext"),
    keyHint: text("key_hint").notNull().default(""),
    ab: date("ab").notNull(),
    /** Fester Lieferant für alle Belege; null: der Verkäufer laut Amazon */
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    /** Bis hierher sind die Umsätze gelesen */
    stand: zeit("stand").notNull(),
    letzterAbruf: zeit("letzter_abruf"),
    letzterFehler: text("letzter_fehler").notNull().default(""),
    /** Gesetzt, solange ein Lauf arbeitet; nach einer Stunde gilt er als abgebrochen */
    laeuftSeit: zeit("laeuft_seit"),
    angelegtAm: zeit("angelegt_am").notNull().defaultNow(),
  },
  (t) => [index("openbuch_amazon_einkauf_contact").on(t.contactId)],
);

export const amazonEinkaeufe = pgTable(
  "openbuch_amazon_einkaeufe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bestellung: text("bestellung").notNull(),
    sendung: text("sendung").notNull(),
    posten: text("posten").notNull(),
    art: text("art", { enum: ["rechnung", "gutschrift"] }).notNull(),
    /** Bei einer Gutschrift der Umsatz bei Amazon: Eine Lieferung kann mehrere haben */
    umsatz: text("umsatz").notNull().default(""),
    marktplatz: text("marktplatz").notNull(),
    rechnungsnummer: text("rechnungsnummer"),
    verkaeufer: text("verkaeufer").notNull().default(""),
    /** Cent, bei einer Gutschrift positiv */
    brutto: bigint("brutto", { mode: "number" }).notNull(),
    waehrung: text("waehrung").notNull(),
    tag: date("tag").notNull(),
    status: text("status", { enum: EINKAUF_STAENDE }).notNull().default("offen"),
    /** Report bei Amazon, solange er entsteht */
    reportId: text("report_id"),
    versuche: smallint("versuche").notNull().default(0),
    naechsterVersuch: zeit("naechster_versuch").notNull().defaultNow(),
    grund: text("grund").notNull().default(""),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    angelegtAm: zeit("angelegt_am").notNull().defaultNow(),
  },
  (t) => [
    unique("openbuch_amazon_einkaeufe_bestellung_sendung_art_umsatz_key").on(t.bestellung, t.sendung, t.art, t.umsatz),
    index("openbuch_amazon_einkaeufe_tag").on(t.tag.desc()),
    index("openbuch_amazon_einkaeufe_document").on(t.documentId),
  ],
);
