import type { BasisPoints, Cents, Ergebnisanteil, Verteilungsregel } from "@haben/core";
import { bigint, boolean, date, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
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

const partner = () =>
  integer("partner_number")
    .notNull()
    .references(() => gbrPartners.id, { onDelete: "restrict" });
const cent = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();

/** Was der Gesellschaftsvertrag vor dem Schlüssel (gbr_shares) regelt, je Wirtschaftsjahr; ohne Zeile gilt das Gesetz */
export const profitRules = pgTable("openbuch_profit_rules", {
  year: integer("year").primaryKey(),
  interest: integer("interest").$type<BasisPoints>().notNull().default(0),
  interestBasis: text("interest_basis", { enum: ["fest", "gesamt"] })
    .notNull()
    .default("fest"),
  onlyFromProfit: boolean("only_from_profit").notNull().default(true),
  generalAccount: text("general_account", { enum: ["variabel", "darlehen"] })
    .notNull()
    .default("variabel"),
  limitedAccount: text("limited_account", { enum: ["variabel", "darlehen"] })
    .notNull()
    .default("variabel"),
  lossAccount: boolean("loss_account").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Feste Beträge je Gesellschafter vor dem Rest */
export const profitAdvances = pgTable(
  "openbuch_profit_advances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    year: integer("year").notNull(),
    partnerNumber: partner(),
    kind: text("kind", { enum: ["taetigkeit", "haftung", "sonstig"] }).notNull(),
    amount: cent("amount").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("openbuch_profit_advances_year_partner_number_kind_key").on(t.year, t.partnerNumber, t.kind)],
);

/** Gebuchte Verteilung, nur anhängbar; ihre Buchungen tragen die id als source_id */
export const profitDistributions = pgTable("openbuch_profit_distributions", {
  id: uuid("id").primaryKey().defaultRandom(),
  year: integer("year").notNull(),
  netIncome: cent("net_income").notNull(),
  figures: jsonb("figures")
    .$type<{
      regel: Verteilungsregel;
      anteile: Ergebnisanteil[];
      schluessel: { quelle: "jahr" | "vorjahr" | "einlagen" | "koepfe"; gewichte: [number, number][] };
    }>()
    .notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Ergänzungsbilanz und Feststellungen nach § 15a Abs. 4 EStG, die nicht aus den Büchern kommen */
export const partnerTaxInputs = pgTable(
  "openbuch_partner_tax_inputs",
  {
    year: integer("year").notNull(),
    partnerNumber: partner(),
    supplementaryResult: cent("supplementary_result"),
    supplementaryCapital: cent("supplementary_capital"),
    offsettableLoss: cent("offsettable_loss"),
    liabilityUsed: cent("liability_used"),
    deductedLosses: cent("deducted_losses"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.year, t.partnerNumber] })],
);

/** Sonderbetriebsvermögen eines Gesellschafters als Übergabeliste */
export const specialAssets = pgTable("openbuch_special_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  partnerNumber: partner(),
  kind: text("kind", { enum: ["wirtschaftsgut", "schuld"] }).notNull(),
  name: text("name").notNull(),
  since: date("since").notNull(),
  until: date("until"),
  amount: cent("amount").notNull(),
  note: text("note").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
