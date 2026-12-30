import type { MailLanguage, MailTemplateKind } from "@haben/core";
import { boolean, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { deliveryNotes, mailLog, orderConfirmations } from "../schema.ts";

/* Dateien für den Versand und was hinausging (drizzle-openbuch/mahnen_0002_mail.sql) */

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

/** `id` ist die im Mail-Protokoll */
export const mailContents = pgTable("openbuch_mail_contents", {
  id: uuid("id")
    .primaryKey()
    .references(() => mailLog.id),
  body: text("body").notNull(),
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
