import type { Cents } from "@haben/core";
import { bigint, boolean, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { deliveryNotes, dunnings, invoices, orderConfirmations, quotes } from "../schema.ts";

/* Kundenportal; angelegt in drizzle-openbuch/kundenportal_*.sql, mit Sperren und Audit-Triggern dort */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

export const LINK_KINDS = ["angebot", "auftragsbestaetigung", "lieferschein", "rechnung", "mahnung"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const portalSettings = pgTable("openbuch_portal_settings", {
  id: smallint("id").primaryKey().default(1),
  active: boolean("active").notNull().default(false),
  /** Eigene Adresse für Kundenlinks, leer = die der Instanz */
  baseUrl: text("base_url").notNull().default(""),
  linkInMails: boolean("link_in_mails").notNull().default(false),
  validDays: smallint("valid_days").notNull().default(90),
  imprintUrl: text("imprint_url").notNull().default(""),
  privacyUrl: text("privacy_url").notNull().default(""),
  updatedAt: zeit("updated_at").notNull().defaultNow(),
});

export const documentLinks = pgTable(
  "openbuch_document_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: LINK_KINDS }).notNull(),
    quoteId: uuid("quote_id").references(() => quotes.id),
    orderConfirmationId: uuid("order_confirmation_id").references(() => orderConfirmations.id),
    deliveryNoteId: uuid("delivery_note_id").references(() => deliveryNotes.id),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    dunningId: uuid("dunning_id").references(() => dunnings.id),
    tokenHash: text("token_hash").notNull().unique(),
    /** Wonach die Seite vor dem Beleg fragt: Postleitzahl der Rechnungsanschrift oder Code per E-Mail */
    challenge: text("challenge", { enum: ["plz", "code"] }).notNull(),
    /** Wie der Link hinausging: kopiert, mit einer E-Mail oder auf dem Blatt gedruckt */
    origin: text("origin", { enum: ["kopiert", "mail", "beleg"] }).notNull(),
    recipient: text("recipient").notNull().default(""),
    expiresAt: zeit("expires_at").notNull(),
    revokedAt: zeit("revoked_at"),
    /** Nach zu vielen Fehlversuchen gesperrt */
    lockedAt: zeit("locked_at"),
    createdBy: text("created_by").notNull(),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [index("openbuch_document_links_quote").on(t.quoteId), index("openbuch_document_links_invoice").on(t.invoiceId)],
);

export const documentLinkEvents = pgTable("openbuch_document_link_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  linkId: uuid("link_id")
    .notNull()
    .references(() => documentLinks.id),
  type: text("type", { enum: ["geoeffnet", "heruntergeladen", "code_gesendet", "gesperrt", "entsperrt", "zurueckgezogen"] }).notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

export const portalCodes = pgTable("openbuch_portal_codes", {
  linkId: uuid("link_id")
    .primaryKey()
    .references(() => documentLinks.id),
  codeHash: text("code_hash").notNull(),
  expiresAt: zeit("expires_at").notNull(),
});

export const portalAttempts = pgTable("openbuch_portal_attempts", {
  key: text("key").primaryKey(),
  windowStart: zeit("window_start").notNull().defaultNow(),
  count: integer("count").notNull().default(1),
});

export const LEGAL_TEXT_KINDS = ["agb", "widerruf"] as const;
export type LegalTextKind = (typeof LEGAL_TEXT_KINDS)[number];

/** AGB und Widerrufsbelehrung, jede Fassung bleibt; die jüngste gilt, eine leere heißt: keine */
export const legalTexts = pgTable("openbuch_legal_texts", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: LEGAL_TEXT_KINDS }).notNull(),
  version: integer("version").notNull(),
  body: text("body").notNull().default(""),
  filename: text("filename"),
  sha256: text("sha256"),
  size: integer("size"),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

export const quoteAnswers = pgTable("openbuch_quote_answers", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: uuid("quote_id")
    .notNull()
    .references(() => quotes.id),
  linkId: uuid("link_id").references(() => documentLinks.id),
  channel: text("channel", { enum: ["online", "vor_ort"] }).notNull(),
  answer: text("answer", { enum: ["angenommen", "abgelehnt"] }).notNull(),
  name: text("name").notNull(),
  place: text("place").notNull().default(""),
  email: text("email").notNull().default(""),
  customerType: text("customer_type", { enum: ["privat", "unternehmen"] }),
  reason: text("reason").notNull().default(""),
  choices: integer("choices").array().notNull().default([]),
  /** Summe der Annahme samt gewählter Positionen in der Währung des Angebots */
  gross: bigint("gross", { mode: "number" }).$type<Cents>().notNull(),
  currency: text("currency").notNull(),
  quotePruefwert: text("quote_pruefwert").notNull(),
  termsId: uuid("terms_id").references(() => legalTexts.id),
  withdrawalId: uuid("withdrawal_id").references(() => legalTexts.id),
  /** Ausdrücklich verlangt, vor Ablauf der Widerrufsfrist zu beginnen (§ 356 Abs. 5, § 357a Abs. 2 BGB) */
  earlyStart: boolean("early_start").notNull().default(false),
  signed: boolean("signed").notNull().default(false),
  ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""),
  filename: text("filename"),
  sha256: text("sha256"),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});

export const quoteWithdrawals = pgTable("openbuch_quote_withdrawals", {
  id: uuid("id").primaryKey().defaultRandom(),
  answerId: uuid("answer_id")
    .notNull()
    .references(() => quoteAnswers.id),
  name: text("name").notNull(),
  email: text("email").notNull(),
  scope: text("scope").notNull().default(""),
  ip: text("ip").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: zeit("created_at").notNull().defaultNow(),
});
