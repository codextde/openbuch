import { boolean, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Freistellungsbescheinigung zum Steuerabzug bei Bauleistungen (§ 48b EStG) */
export const exemptionCertificates = pgTable("openbuch_exemption_certificates", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Nummer der Bescheinigung (Sicherheitsnummer) */
  number: text("number").notNull(),
  taxOffice: text("tax_office").notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to").notNull(),
  preselect: boolean("preselect").notNull().default(true),
  filename: text("filename").notNull(),
  sha256: text("sha256").notNull(),
  size: integer("size").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
