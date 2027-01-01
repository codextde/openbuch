import { bigint, date, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { kontenrahmenEnum, ownAccounts } from "../schema.ts";

/** Tabelle aus drizzle-openbuch/konten_0001_kontenrahmen_wechsel.sql: ein eigenes Konto und sein Gegenstück im anderen Kontenrahmen */
export const kontenrahmenKonten = pgTable("openbuch_kontenrahmen_konten", {
  id: uuid("id").primaryKey().defaultRandom(),
  skr03Id: uuid("skr03_id")
    .notNull()
    .unique()
    .references(() => ownAccounts.id, { onDelete: "cascade" }),
  skr04Id: uuid("skr04_id")
    .notNull()
    .unique()
    .references(() => ownAccounts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Vorträge einer Bilanz beim Wechsel (drizzle-openbuch/reste-bank_0006_kontenrahmen_vortrag.sql): je Bestandskonto des alten Rahmens
 * sein Konto im neuen, ab dem ersten Tag des neuen Wirtschaftsjahres. Fest, sobald darin gebucht ist.
 */
export const kontenrahmenVortraege = pgTable(
  "openbuch_kontenrahmen_vortraege",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ab: date("ab").notNull(),
    von: kontenrahmenEnum("von").notNull(),
    konto: text("konto").notNull(),
    neuesKonto: text("neues_konto").notNull(),
    /** Soll − Haben am Tag davor */
    saldo: bigint("saldo", { mode: "number" }).notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("openbuch_kontenrahmen_vortraege_einmal").on(t.ab, t.konto)],
);
