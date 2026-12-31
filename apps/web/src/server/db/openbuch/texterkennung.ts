import type { PageText } from "@speicherstadt/pdf";
import { integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Wie weit die Texterkennung eines Scans oder Fotos ist (drizzle-openbuch/mobil_0003_texterkennung.sql) */
export const texterkennung = pgTable("openbuch_texterkennung", {
  documentId: uuid("document_id").primaryKey(),
  stand: text("stand").$type<"offen" | "fertig" | "aufgegeben">().notNull().default("offen"),
  versuche: integer("versuche").notNull().default(1),
  begonnenAt: timestamp("begonnen_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Die Wörter einer erkannten Seite, in derselben Form wie aus der Textebene eines PDF */
export const erkannteSeiten = pgTable(
  "openbuch_erkannte_seiten",
  {
    documentId: uuid("document_id").notNull(),
    seite: integer("seite").notNull(),
    inhalt: jsonb("inhalt").$type<PageText>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.seite] })],
);
