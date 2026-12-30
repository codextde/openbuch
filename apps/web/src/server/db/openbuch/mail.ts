import type { MailLanguage, MailTemplateKind } from "@haben/core";
import { boolean, customType, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { deliveryNotes, mailLog, orderConfirmations } from "../schema.ts";

/* Dateien für den Versand und was hinausging (drizzle-openbuch/mahnen_0002_mail.sql) */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

const datei = {
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  sha256: text("sha256").notNull(),
  size: integer("size").notNull(),
};

/** Ohne `kind` im Versandformular hochgeladen; mit `templateId` nur an dieser benannten Vorlage, sonst an jeder E-Mail der Art */
export const mailFiles = pgTable("openbuch_mail_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").$type<MailTemplateKind>(),
  language: text("language").$type<MailLanguage>(),
  templateId: text("template_id"),
  ...datei,
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** E-Mail an der Vorlage einer wiederkehrenden Rechnung; null = Standardvorlage */
export type Serienmail = { art: "vorlage"; id: string } | { art: "text"; subject: string; body: string };

export const recurringMail = pgTable("recurring_invoices", { id: uuid("id").primaryKey(), mail: jsonb("openbuch_mail").$type<Serienmail>() });

/** Woher ein Anhang kam; „unterlage“: aus den Dateien am Kontakt, die nur sieht, wer Kontakte sehen darf */
export type Dateiherkunft = "beleg" | "datei" | "unterlage";

/** `id` ist die im Mail-Protokoll */
export const mailContents = pgTable("openbuch_mail_contents", {
  id: uuid("id")
    .primaryKey()
    .references(() => mailLog.id),
  bodySha256: text("body_sha256").notNull(),
  /** Ob die E-Mail ankam, ist offen */
  ungewiss: boolean("ungewiss").notNull().default(false),
  orderConfirmationId: uuid("order_confirmation_id").references(() => orderConfirmations.id),
  deliveryNoteId: uuid("delivery_note_id").references(() => deliveryNotes.id),
  /** Entwurf einer Rechnung oder eines Angebots; er kann inzwischen gelöscht oder festgeschrieben sein */
  draftId: uuid("draft_id"),
});

export const mailContentFiles = pgTable("openbuch_mail_content_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  mailId: uuid("mail_id")
    .notNull()
    .references(() => mailContents.id),
  position: smallint("position").notNull(),
  ...datei,
  herkunft: text("herkunft").$type<Dateiherkunft>().notNull(),
});

/** Eine gewählte Datei: `datei` aus openbuch_mail_files, `unterlage` vom Kontakt */
export interface GewaehlteDatei {
  art: "datei" | "unterlage";
  id: string;
}

/** Zusatz am geplanten Versand (scheduledMails in schema.ts) */
export const scheduledMailZusatz = pgTable("scheduled_mails", {
  id: uuid("id").primaryKey(),
  dateien: jsonb("openbuch_files").$type<GewaehlteDatei[]>(),
  anPdf: boolean("openbuch_into_pdf").notNull().default(false),
});

/** Mit Google oder Microsoft verbundenes Postfach (drizzle-openbuch/mahnen_0004_postfach.sql); in `ciphertext` steht ein Postfachgeheimnis */
export const mailAccounts = pgTable("openbuch_mail_accounts", {
  id: text("id", { enum: ["google", "microsoft"] }).primaryKey(),
  clientId: text("client_id").notNull(),
  tenant: text("tenant").notNull().default(""),
  ciphertext: bytea("ciphertext").notNull(),
  /** Verbundenes Postfach; null = nur der Client ist eingetragen */
  address: text("address"),
  /** Kennung des Kontos beim Anbieter */
  accountId: text("account_id"),
  fromAddress: text("from_address"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
