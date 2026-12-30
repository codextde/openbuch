import type { Cents } from "@haben/core";
import { bigint, boolean, date, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { gbrPartners } from "../schema.ts";

/** Rolle, Person und Steuerdaten eines Gesellschafters; ohne Zeile: natürliche Person, persönlich haftend */
export const partnerDetails = pgTable("openbuch_partner_details", {
  partnerNumber: integer("partner_number")
    .primaryKey()
    .references(() => gbrPartners.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["vollhafter", "teilhafter"] })
    .notNull()
    .default("vollhafter"),
  person: text("person", { enum: ["natuerlich", "gesellschaft", "koerperschaft"] })
    .notNull()
    .default("natuerlich"),
  street: text("street").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default("DE"),
  /** Beim Finanzamt des Gesellschafters, nicht die der Gesellschaft */
  taxNumber: text("tax_number").notNull().default(""),
  taxOffice: text("tax_office").notNull().default(""),
  /** IdNr. nach § 139b AO, nur natürliche Personen */
  taxId: text("tax_id").notNull().default(""),
  birthDate: date("birth_date"),
  enteredOn: date("entered_on"),
  leftOn: date("left_on"),
  /** Empfangsbevollmächtigte Person (§ 183 AO), höchstens eine */
  receivesNotices: boolean("receives_notices").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Vereinbarte Einlage und Haftsumme des Kommanditisten (§ 172 Abs. 1 HGB), gültig ab einem Tag */
export const partnerContributions = pgTable(
  "openbuch_partner_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerNumber: integer("partner_number")
      .notNull()
      .references(() => gbrPartners.id, { onDelete: "cascade" }),
    validFrom: date("valid_from").notNull(),
    agreed: bigint("agreed", { mode: "number" }).$type<Cents>().notNull(),
    liability: bigint("liability", { mode: "number" }).$type<Cents>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("openbuch_partner_contributions_partner_number_valid_from_key").on(t.partnerNumber, t.validFrom)],
);
