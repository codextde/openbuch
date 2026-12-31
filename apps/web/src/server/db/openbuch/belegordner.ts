import { boolean, customType, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { documents } from "../schema.ts";

/* Belegordner; angelegt in drizzle-openbuch/firmen_0003_belegordner.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const ORDNER_ARTEN = ["ordner", "webdav"] as const;
export const DATEI_ERGEBNISSE = ["uebernommen", "doppelt", "abgelehnt"] as const;

export const belegordner = pgTable(
  "openbuch_belegordner",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    art: text("art", { enum: ORDNER_ARTEN }).notNull(),
    name: text("name").notNull(),
    /** Unterordner des freigegebenen Ordners (leer: er selbst) oder Adresse des WebDAV-Ordners */
    adresse: text("adresse").notNull(),
    benutzer: text("benutzer").notNull().default(""),
    ciphertext: bytea("ciphertext"),
    /** Unterordner für übernommene Dateien */
    ziel: text("ziel").notNull().default("Übernommen"),
    aktiv: boolean("aktiv").notNull().default(true),
    letzterLauf: zeit("letzter_lauf"),
    letzterFehler: text("letzter_fehler").notNull().default(""),
    /** Gesetzt, solange ein Lauf den Ordner hat; nach einer Stunde gilt er als abgebrochen */
    laeuftSeit: zeit("laeuft_seit"),
    angelegtAm: zeit("angelegt_am").notNull().defaultNow(),
  },
  (t) => [unique("openbuch_belegordner_art_adresse_key").on(t.art, t.adresse)],
);

export const belegordnerDateien = pgTable(
  "openbuch_belegordner_dateien",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ordnerId: uuid("ordner_id")
      .notNull()
      .references(() => belegordner.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Größe und Zeit oder ETag: erkennt dieselbe Datei wieder, wenn sie liegen blieb */
    kennzeichen: text("kennzeichen").notNull(),
    sha256: text("sha256"),
    ergebnis: text("ergebnis", { enum: DATEI_ERGEBNISSE }).notNull(),
    grund: text("grund").notNull().default(""),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    /** Liegt im Unterordner; ist sie wieder da, hat sie jemand zurückgelegt */
    abgelegt: boolean("abgelegt").notNull().default(false),
    am: zeit("am").notNull().defaultNow(),
  },
  (t) => [
    unique("openbuch_belegordner_dateien_ordner_id_name_kennzeichen_key").on(t.ordnerId, t.name, t.kennzeichen),
    index("openbuch_belegordner_dateien_am").on(t.ordnerId, t.am.desc()),
    index("openbuch_belegordner_dateien_document").on(t.documentId),
  ],
);
