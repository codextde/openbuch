import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Belege, die in ihren Listen ausgeblendet sind; je Zeile genau einer */
export const documentArchive = pgTable("openbuch_document_archive", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceId: uuid("invoice_id"),
  quoteId: uuid("quote_id"),
  orderConfirmationId: uuid("order_confirmation_id"),
  deliveryNoteId: uuid("delivery_note_id"),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
