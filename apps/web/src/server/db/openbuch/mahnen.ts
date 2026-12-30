import type { Mahnplan } from "@haben/core";
import { jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { dunnings } from "../schema.ts";

/* Mahnlauf: Pläne der Firma und der Kunden und zurückgenommene Mahnungen (drizzle-openbuch/mahnen_*.sql) */

export const companyMahnplan = pgTable("company", {
  id: smallint("id").primaryKey(),
  mahnplan: jsonb("dunning_plan").$type<Mahnplan>(),
});

/** null = wie die Firma */
export const contactMahnplan = pgTable("contacts", {
  id: uuid("id").primaryKey(),
  mahnplan: jsonb("dunning_plan").$type<Mahnplan>(),
});

/** `id` ist die der Mahnung */
export const dunningWithdrawals = pgTable("openbuch_dunning_withdrawals", {
  id: uuid("id")
    .primaryKey()
    .references(() => dunnings.id),
  /** Intern, steht auf keinem Schreiben */
  reason: text("reason").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
