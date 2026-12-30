import { type AnyPgColumn, date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { contactFiles, contactNotes, contacts, deliveryNotes, documents, invoices, orderConfirmations, quotes, tags, user } from "../schema.ts";

/* Zeitleiste am Kontakt: Aufgaben, Kommentare und Tags daran; angelegt in drizzle-openbuch/crm_0001_verlauf.sql */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
/** Setzt ein Trigger bei jeder Änderung neu (crm_0005_audit_zufall.sql) */
const auditZufall = () => uuid("audit_zufall").notNull().defaultRandom();

export const aufgaben = pgTable("openbuch_aufgaben", {
  id: uuid("id").primaryKey().defaultRandom(),
  titel: text("titel").notNull(),
  text: text("text").notNull().default(""),
  faelligAm: date("faellig_am", { mode: "string" }),
  erinnernAt: zeit("erinnern_at"),
  zustaendig: text("zustaendig").references(() => user.id, { onDelete: "set null" }),
  contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
  /** Höchstens einer dieser fünf */
  quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
  orderConfirmationId: uuid("order_confirmation_id").references(() => orderConfirmations.id, { onDelete: "set null" }),
  deliveryNoteId: uuid("delivery_note_id").references(() => deliveryNotes.id, { onDelete: "set null" }),
  invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  /** Konto ohne Fremdschlüssel: Auch nach dem Entfernen eines Zugangs steht da, wer es war (zugang-name.ts) */
  erstelltVon: text("erstellt_von"),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  geaendertAt: zeit("geaendert_at"),
  erledigtAt: zeit("erledigt_at"),
  erledigtVon: text("erledigt_von"),
  auditZufall: auditZufall(),
});

/** `id` ist die des Angebots, zu dem niemand mehr nachfassen will */
export const verworfeneVorschlaege = pgTable("openbuch_aufgaben_verworfen", {
  id: uuid("id")
    .primaryKey()
    .references(() => quotes.id, { onDelete: "cascade" }),
  verworfenAt: zeit("verworfen_at").notNull().defaultNow(),
});

const mit = (name: string, ziel: () => AnyPgColumn) => uuid(name).references(ziel, { onDelete: "cascade" });

/** Interner Kommentar, genau ein Bezug je Zeile */
export const kommentare = pgTable("openbuch_kommentare", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: mit("quote_id", () => quotes.id),
  orderConfirmationId: mit("order_confirmation_id", () => orderConfirmations.id),
  deliveryNoteId: mit("delivery_note_id", () => deliveryNotes.id),
  invoiceId: mit("invoice_id", () => invoices.id),
  documentId: mit("document_id", () => documents.id),
  contactFileId: mit("contact_file_id", () => contactFiles.id),
  aufgabeId: mit("aufgabe_id", () => aufgaben.id),
  text: text("text").notNull(),
  erstelltVon: text("erstellt_von"),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  geaendertAt: zeit("geaendert_at"),
  auditZufall: auditZufall(),
});

/** Tag an einem Eintrag der Zeitleiste, genau ein Objekt je Zeile; Tags der Kontakte stehen in contact_tags */
export const tagLinks = pgTable("openbuch_tag_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  tagId: uuid("tag_id")
    .notNull()
    .references(() => tags.id),
  noteId: mit("note_id", () => contactNotes.id),
  contactFileId: mit("contact_file_id", () => contactFiles.id),
  aufgabeId: mit("aufgabe_id", () => aufgaben.id),
  quoteId: mit("quote_id", () => quotes.id),
  orderConfirmationId: mit("order_confirmation_id", () => orderConfirmations.id),
  deliveryNoteId: mit("delivery_note_id", () => deliveryNotes.id),
  invoiceId: mit("invoice_id", () => invoices.id),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});
