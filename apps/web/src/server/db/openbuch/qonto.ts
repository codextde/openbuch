import { boolean, customType, date, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { documents } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/konten_0006_qonto.sql */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export interface QontoKontoStand {
  uid: string;
  iban: string;
  name: string;
  /** Konto in OpenBuch; null, solange es dort keines mit dieser IBAN gibt */
  bankAccountId: string | null;
  /** Ruft OpenBuch die Umsätze dieses Kontos über Qonto ab */
  umsaetze: boolean;
  syncedTo: string | null;
}

export const qonto = pgTable("openbuch_qonto", {
  id: uuid("id").primaryKey().defaultRandom(),
  einzige: boolean("einzige").notNull().default(true).unique(),
  organisation: text("organisation").notNull(),
  ciphertext: bytea("ciphertext").notNull(),
  ab: date("ab", { mode: "string" }).notNull(),
  belege: boolean("belege").notNull().default(true),
  rhythmus: text("rhythmus", { enum: ["stuendlich", "taeglich"] })
    .notNull()
    .default("stuendlich"),
  konten: jsonb("konten").$type<QontoKontoStand[]>().notNull().default([]),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  lastError: text("last_error").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const qontoBelege = pgTable("openbuch_qonto_belege", {
  dateiId: text("datei_id").primaryKey(),
  umsatzId: text("umsatz_id").notNull(),
  name: text("name").notNull(),
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  hinweis: text("hinweis").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
