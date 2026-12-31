import type { Cents } from "@haben/core";
import { bigint, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { cashEntries, payslips, sepaTransfers } from "../schema.ts";

/* Beiträge und Lohnsteuer in SEPA-Dateien und bar ausgezahlter Lohn (drizzle-openbuch/lohn-meldungen_0004_zahlungen.sql) */

export const sepaAbgaben = pgTable("openbuch_sepa_abgaben", {
  id: uuid("id").primaryKey().defaultRandom(),
  transferId: uuid("transfer_id")
    .notNull()
    .references(() => sepaTransfers.id),
  /** Beitragsnachweis („beitragsnachweis:2026-12:15027365“), Lohnsteuer-Anmeldung („lsta:2026-12“) oder Zahlung an Dritte („dritte:<id>:2026-12“) */
  gegenstand: text("gegenstand").notNull(),
  endToEndId: text("end_to_end_id").notNull().unique(),
  amount: bigint("amount", { mode: "number" }).$type<Cents>().notNull(),
  creditorName: text("creditor_name").notNull(),
  creditorIban: text("creditor_iban").notNull(),
  remittance: text("remittance").notNull(),
});

export const lohnBarzahlungen = pgTable("openbuch_lohn_barzahlungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  payslipId: uuid("payslip_id")
    .notNull()
    .references(() => payslips.id),
  cashEntryId: uuid("cash_entry_id")
    .notNull()
    .unique()
    .references(() => cashEntries.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
