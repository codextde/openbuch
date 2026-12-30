import { date, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { bankAccounts } from "../schema.ts";

/* Tabellen aus drizzle-openbuch/konten_0004_bankwechsel.sql */

const kontoId = () =>
  uuid("bank_account_id")
    .notNull()
    .references(() => bankAccounts.id, { onDelete: "cascade" });

/** Frühere IBANs eines Kontos; die geltende steht in bank_accounts */
export const kontoIbans = pgTable("openbuch_konto_ibans", {
  id: uuid("id").primaryKey().defaultRandom(),
  bankAccountId: kontoId(),
  iban: text("iban").notNull().unique(),
  /** Letzter Tag mit dieser IBAN */
  bis: date("bis", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Zahlungspartner, denen die neue IBAN schon mitgeteilt ist */
export const ibanMeldungen = pgTable(
  "openbuch_iban_meldungen",
  {
    bankAccountId: kontoId(),
    iban: text("iban").notNull(),
    partner: text("partner").notNull(),
    erledigtAt: timestamp("erledigt_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.bankAccountId, t.iban, t.partner] })],
);

/** Konten, die im Gesamtstand nicht mitzählen */
export const kontenOhneSumme = pgTable("openbuch_konten_ohne_summe", { bankAccountId: kontoId().primaryKey() });
