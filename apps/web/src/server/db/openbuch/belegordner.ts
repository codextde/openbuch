import { boolean, customType, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { documents } from "../schema.ts";

/* Belegordner; angelegt in drizzle-openbuch/firmen_0003_belegordner.sql und anbindungen_0002_cloud.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Mit Anmeldung beim Anbieter, je Art ein Konto */
export const CLOUD_ARTEN = ["onedrive", "googledrive", "dropbox"] as const;
export type CloudArt = (typeof CLOUD_ARTEN)[number];
export const ORDNER_ARTEN = ["ordner", "webdav", ...CLOUD_ARTEN] as const;
export const DATEI_ERGEBNISSE = ["uebernommen", "doppelt", "abgelehnt"] as const;

export const belegordner = pgTable(
  "openbuch_belegordner",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    art: text("art", { enum: ORDNER_ARTEN }).notNull(),
    name: text("name").notNull(),
    /** Unterordner des freigegebenen Ordners (leer: er selbst), Adresse des WebDAV-Ordners oder Kennung des Ordners in der Cloud */
    adresse: text("adresse").notNull(),
    /** Nur Cloud: der Weg zum Ordner, zum Anzeigen */
    pfad: text("pfad").notNull().default(""),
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

/** Das Konto je Anbieter; in `ciphertext` steht ein Kontogeheimnis (cloud-konto.ts) */
export const belegordnerKonten = pgTable("openbuch_belegordner_konten", {
  id: text("id", { enum: CLOUD_ARTEN }).primaryKey(),
  clientId: text("client_id").notNull(),
  /** Nur Microsoft; leer = jedes Verzeichnis */
  tenant: text("tenant").notNull().default(""),
  ciphertext: bytea("ciphertext").notNull(),
  /** E-Mail-Adresse des verbundenen Kontos; null = nur der Client ist eingetragen */
  adresse: text("adresse"),
  kontoId: text("konto_id"),
  verbundenAm: zeit("verbunden_am"),
  entzogenAm: zeit("entzogen_am"),
  letzterFehler: text("letzter_fehler").notNull().default(""),
  geaendertAm: zeit("geaendert_am").notNull().defaultNow(),
});
