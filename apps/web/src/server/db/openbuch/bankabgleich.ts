import { sql } from "drizzle-orm";
import { bigint, boolean, date, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { bankAccounts, bankImports, bankTransactions, costCenters, documents, ownAccounts } from "../schema.ts";

/* Tabellen von OpenBuch zum Bankabgleich; angelegt in drizzle-openbuch/bankabgleich_*.sql und upstream5_*.sql */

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

/** Am selben Tag gilt der Auszug vor dem Bericht über den laufenden Tag, gleich welcher zuletzt importiert ist. Für `orderBy` auf `bank_imports` */
export const auszugVorBericht = sql`(${bankImports.format} = 'camt052')`;

/**
 * Ältere FinTS-Importe beginnen beim angefragten Tag, auch wenn die Bank erst später geliefert hat (#4348).
 * Im Anfangssaldo stecken die nachgeholten älteren Umsätze schon. Für die Wahl des ersten Auszugs zählt
 * deshalb der erste Umsatz des Imports. Von übersprungenen Dubletten ist nur die Anzahl gespeichert.
 * Bei einem vorne verkürzten Abruf sind es die jüngsten damals schon bekannten Umsätze des Zeitraums.
 * Ein reiner Endsaldo enthält den Stichtag bereits, als Anfangssaldo gilt er erst am Folgetag.
 */
export function abgleichBeginn() {
  const bi = bankImports;
  const imZeitraum = sql`u.bank_account_id = ${bi.bankAccountId} and u.booking_date between ${bi.periodFrom} and ${bi.periodTo}`;
  const neu = sql`(select min(u.booking_date) from bank_transactions u where ${imZeitraum} and u.import_id = ${bi.id})`;
  const wiederholt = sql`(select min(d.booking_date) from (
    select u.booking_date from bank_transactions u
    where ${imZeitraum} and u.import_id <> ${bi.id} and u.created_at <= ${bi.createdAt}
      and not exists (select 1 from ${importZurueckgenommen} z where u.import_id in (z.import_id, z.gegen_import_id))
    order by u.booking_date desc limit ${bi.skipped}
  ) d)`;
  return sql<string>`case
    when ${bi.format} <> 'fints' then ${bi.periodFrom}
    when ${bi.added} = 0 and ${bi.skipped} = 0 then ${bi.periodTo} + 1
    else coalesce(least(${neu}, ${wiederholt}), ${bi.periodFrom})
  end`;
}

/** Ab wann ein Abruf über FinTS alle Umsätze kennt, wenn sein Zeitraum erst mit dem ersten gelieferten beginnt (#4348); nur anhängen */
export const abrufBeginn = pgTable("openbuch_abruf_beginn", {
  importId: uuid("import_id")
    .primaryKey()
    .references(() => bankImports.id),
  ab: date("ab", { mode: "string" }).notNull(),
});

/** Ab wann ein Import alle Umsätze kennt: Davor kann einer fehlen, bis zu seinem ersten war nur Ruhe. Für Abfragen auf `bank_imports` */
export const importKenntAb = sql<
  string | null
>`coalesce((select b.ab from openbuch_abruf_beginn b where b.import_id = ${bankImports.id}), ${bankImports.periodFrom})::text`;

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
