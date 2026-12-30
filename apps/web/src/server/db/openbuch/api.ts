import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { contacts, documents, invoices, mcpTokens, webhooks } from "../schema.ts";

/* Tabellen von OpenBuch zu API, Webhooks und Tokens; angelegt in drizzle-openbuch/api_*.sql */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Antworten auf Aufrufe mit Idempotency-Key, für einen Tag; `status` leer = der Aufruf läuft noch, ab 500 = Ergebnis unbekannt */
export const apiWiederholungen = pgTable(
  "openbuch_api_wiederholungen",
  {
    tokenId: uuid("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    schluessel: text("schluessel").notNull(),
    /** SHA-256 über Methode, Pfad und Body */
    anfrage: text("anfrage").notNull(),
    status: integer("status"),
    /** Body und Location als JSON, verschlüsselt (crypto.ts) */
    antwort: bytea("antwort"),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.schluessel] }), index("openbuch_api_wiederholungen_alter").on(t.createdAt)],
);

/** Von Triggern vorgemerkte Ereignisse der Webhooks, bis der Zusteller sie holt; die Spalte vorgang (Transaktion) setzt die Datenbank */
export const webhookEreignisse = pgTable("openbuch_webhook_ereignisse", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  art: text("art").notNull(),
  objektId: uuid("objekt_id").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

/** Als überfällig gemeldete Rechnungen; mit neuer Fälligkeit meldet der Abgleich sie erneut */
export const webhookUeberfaellig = pgTable("openbuch_webhook_ueberfaellig", {
  invoiceId: uuid("invoice_id")
    .primaryKey()
    .references(() => invoices.id, { onDelete: "cascade" }),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  gemeldetAt: zeit("gemeldet_at").notNull().defaultNow(),
});

/** Webhooks, deren Empfänger seit `seit` nicht antwortet; mit `pausiertAt` hat OpenBuch sie deshalb pausiert */
export const webhookStoerungen = pgTable("openbuch_webhook_stoerungen", {
  webhookId: uuid("webhook_id")
    .primaryKey()
    .references(() => webhooks.id, { onDelete: "cascade" }),
  seit: zeit("seit").notNull().defaultNow(),
  anzahl: integer("anzahl").notNull().default(1),
  pausiertAt: zeit("pausiert_at"),
});

/** Getauschte Refresh-Tokens einer OAuth-Verbindung als SHA-256; eins davon wieder zu sehen beendet sie (mcp/oauth.ts) */
export const alteRefreshTokens = pgTable(
  "openbuch_oauth_alte_refresh",
  {
    hash: text("hash").primaryKey(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    getauschtAt: zeit("getauscht_at").notNull().defaultNow(),
  },
  (t) => [index("openbuch_oauth_alte_refresh_token").on(t.tokenId, t.getauschtAt)],
);

/** Gemeldete bald ablaufende API-Tokens; mit neuem Ende meldet der Abgleich sie erneut */
export const tokenHinweise = pgTable(
  "openbuch_token_hinweise",
  {
    tokenId: uuid("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    ende: date("ende", { mode: "string" }).notNull(),
    stufe: integer("stufe").notNull(),
    gemeldetAt: zeit("gemeldet_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.ende, t.stufe] })],
);

const tokenId = () =>
  uuid("token_id")
    .notNull()
    .references(() => mcpTokens.id, { onDelete: "cascade" });

/** Vom KI-Assistenten vorbereitete Auftragsbestätigungen; mit derselben ID entsteht beim Festschreiben die Bestätigung */
export const auftragEntwuerfe = pgTable(
  "openbuch_auftrag_entwuerfe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: tokenId(),
    kennung: text("kennung").notNull(),
    /** Eingabe wie beim Festschreiben (directConfirmationSchema) */
    eingabe: jsonb("eingabe").$type<unknown>().notNull(),
    verworfenAt: zeit("verworfen_at"),
    createdAt: zeit("created_at").notNull().defaultNow(),
    updatedAt: zeit("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("openbuch_auftrag_entwuerfe_kennung").on(t.tokenId, t.kennung)],
);

/** Vom KI-Assistenten vorgeschlagene Änderungen an E-Mail und Anschrift eines Kontakts; je Zugang und Kontakt höchstens eine offen */
export const kontaktVorschlaege = pgTable(
  "openbuch_kontakt_vorschlaege",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: tokenId(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    /** Nur die geänderten Felder (modules/api/openbuch/kontakt-vorschlaege.ts) */
    felder: jsonb("felder").$type<Partial<Record<"email" | "adresszusatz" | "strasse" | "plz" | "ort" | "land", string>>>().notNull(),
    entschiedenAt: zeit("entschieden_at"),
    uebernommen: boolean("uebernommen"),
    createdAt: zeit("created_at").notNull().defaultNow(),
    updatedAt: zeit("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("openbuch_kontakt_vorschlaege_offen").on(t.tokenId, t.contactId).where(sql`${t.entschiedenAt} is null`)],
);

/** Links zum Hochladen von Belegen ohne Anmeldung; ihr Token folgt aus der ID, gespeichert ist es nicht */
export const uploadLinks = pgTable(
  "openbuch_upload_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: tokenId(),
    kennung: text("kennung").notNull(),
    /** So viele Dateien nimmt der Link an */
    dateien: smallint("dateien").notNull(),
    verbraucht: smallint("verbraucht").notNull().default(0),
    expiresAt: zeit("expires_at").notNull(),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [unique("openbuch_upload_links_kennung").on(t.tokenId, t.kennung)],
);

/** Belege, die über einen Link kamen */
export const uploadBelege = pgTable(
  "openbuch_upload_belege",
  {
    linkId: uuid("link_id")
      .notNull()
      .references(() => uploadLinks.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.linkId, t.documentId] }), index("openbuch_upload_belege_document").on(t.documentId)],
);
