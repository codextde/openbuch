import { bigint, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";
import { mailLog, scheduledMails } from "../schema.ts";

/* Dateien an E-Mails; angelegt in drizzle-openbuch/crm_0003_mail_dateien.sql */

/** Woher ein Anhang kommt: Dokument samt seinen Anhängen, Unterlage des Kontakts oder nur für diese E-Mail gewählt */
export type AnhangHerkunft = "dokument" | "unterlage" | "einmalig";

export const mailDateien = pgTable("openbuch_mail_dateien", {
  id: uuid("id").primaryKey().defaultRandom(),
  mailId: uuid("mail_id")
    .notNull()
    .references(() => mailLog.id),
  position: smallint("position").notNull(),
  name: text("name").notNull(),
  groesse: bigint("groesse", { mode: "number" }).notNull(),
  pruefsumme: text("pruefsumme").notNull(),
  herkunft: text("herkunft").$type<AnhangHerkunft>().notNull(),
});

export const geplanteUnterlagen = pgTable("openbuch_geplante_unterlagen", {
  id: uuid("id").primaryKey().defaultRandom(),
  scheduledMailId: uuid("scheduled_mail_id")
    .notNull()
    .references(() => scheduledMails.id, { onDelete: "cascade" }),
  contactFileId: uuid("contact_file_id").notNull(),
});
