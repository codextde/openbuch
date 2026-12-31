import { sql } from "drizzle-orm";
import { bigint, boolean, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { bankAccounts, bankImports, bankTransactions, costCenters, documents, ownAccounts } from "../schema.ts";

/* Tabellen von OpenBuch zum Bankabgleich; angelegt in drizzle-openbuch/bankabgleich_*.sql */

const zeitpunkt = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();

/** Wer eine Lastschrift einzieht: die Gläubiger-ID, die Geschäftsbereichskennung darin als ZZZ (glaeubigerKennung in @haben/core) */
export const umsatzGlaeubiger = pgTable("openbuch_umsatz_glaeubiger", {
  transactionId: uuid("transaction_id")
    .primaryKey()
    .references(() => bankTransactions.id, { onDelete: "cascade" }),
  glaeubigerId: text("glaeubiger_id").notNull(),
});

/** Für welchen Umsatz ein noch nicht gebuchter Beleg hochgeladen ist */
export const belegUmsatz = pgTable("openbuch_beleg_umsatz", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => documents.id, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => bankTransactions.id, { onDelete: "cascade" }),
  createdAt: zeitpunkt("created_at"),
});

/** Abgelehnte Vorschläge je Umsatz: ein offener Posten oder eine Buchungsart */
export const vorschlagAbgelehnt = pgTable(
  "openbuch_vorschlag_abgelehnt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransactions.id, { onDelete: "cascade" }),
    art: text("art", { enum: ["posten", "buchung"] }).notNull(),
    /** ID des Postens oder Schlüssel der Buchungsart (buchungsSchluessel) */
    ziel: text("ziel").notNull(),
    gegenpartei: text("gegenpartei"),
    createdAt: zeitpunkt("created_at"),
  },
  (t) => [unique().on(t.transactionId, t.art, t.ziel)],
);

/** Eigene Regeln für Umsätze ohne Rechnung */
export const bankRegeln = pgTable("openbuch_bank_regeln", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  aktiv: boolean("aktiv").notNull().default(true),
  richtung: text("richtung", { enum: ["eingang", "ausgang"] }).notNull(),
  /** Teile des Namens, mit Komma getrennt; einer davon genügt */
  gegenpartei: text("gegenpartei").notNull().default(""),
  zweck: text("zweck").notNull().default(""),
  betragVon: bigint("betrag_von", { mode: "number" }),
  betragBis: bigint("betrag_bis", { mode: "number" }),
  bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, { onDelete: "cascade" }),
  art: text("art", { enum: ["kategorie", "gebuehren", "zinsertrag", "privat"] }).notNull(),
  kategorie: text("kategorie"),
  steuersatz: integer("steuersatz"),
  ownAccountId: uuid("own_account_id").references(() => ownAccounts.id, { onDelete: "cascade" }),
  kost1Id: uuid("kost1_id").references(() => costCenters.id, { onDelete: "set null" }),
  kost2Id: uuid("kost2_id").references(() => costCenters.id, { onDelete: "set null" }),
  /** Ohne Klick buchen */
  automatisch: boolean("automatisch").notNull().default(false),
  /** Schlüssel der mitgelieferten Vorlage, aus der die Regel stammt */
  vorlage: text("vorlage"),
  createdAt: zeitpunkt("created_at"),
  updatedAt: zeitpunkt("updated_at"),
});

/** Zurückgenommene Importe einer Datei mit dem Import ihrer Gegenzeilen; nur anhängen */
export const importZurueckgenommen = pgTable("openbuch_import_zurueckgenommen", {
  importId: uuid("import_id")
    .primaryKey()
    .references(() => bankImports.id),
  gegenImportId: uuid("gegen_import_id")
    .notNull()
    .unique()
    .references(() => bankImports.id),
  grund: text("grund").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Ein Import, der noch etwas belegt: weder zurückgenommen noch selbst die Rücknahme. Für Abfragen auf `bank_imports` */
export const importGilt = sql`not exists (select 1 from openbuch_import_zurueckgenommen z where ${bankImports.id} in (z.import_id, z.gegen_import_id))`;

/** Ausgeblendete Umsätze; nur anhängen, es gilt die letzte Zeile */
export const umsatzAusgeblendet = pgTable("openbuch_umsatz_ausgeblendet", {
  id: uuid("id").primaryKey().defaultRandom(),
  lfd: bigint("lfd", { mode: "number" }).generatedAlwaysAsIdentity(),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => bankTransactions.id),
  ausgeblendet: boolean("ausgeblendet").notNull(),
  grund: text("grund").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Antwort auf das Angebot, eindeutige Zahlungen eines Kontos ohne Klick zuzuordnen; je Konto eine */
export const automatikAngebote = pgTable("openbuch_bank_automatik_angebote", {
  bankAccountId: uuid("bank_account_id")
    .primaryKey()
    .references(() => bankAccounts.id, { onDelete: "cascade" }),
  angenommen: boolean("angenommen").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: zeitpunkt("created_at"),
});

/** Was jemand zu Abbuchung und Beleg gesagt hat: gehört dazu oder nicht; danach fragt OpenBuch für dieses Paar nicht mehr */
export const umsatzBeleg = pgTable(
  "openbuch_umsatz_beleg",
  {
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => bankTransactions.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    gehoert: boolean("gehoert").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: zeitpunkt("created_at"),
  },
  (t) => [primaryKey({ columns: [t.transactionId, t.documentId] })],
);
