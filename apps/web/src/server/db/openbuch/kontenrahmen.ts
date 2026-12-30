import { pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { ownAccounts } from "../schema.ts";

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
