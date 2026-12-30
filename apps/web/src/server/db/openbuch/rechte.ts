import { jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Bereich, Rechte, Stufe } from "../../../openbuch/rechte/bereiche.ts";

/** Rechte je Person und Bereich (drizzle-openbuch/rechte_0001_rechte.sql); jede Änderung beendet per Trigger die Sitzungen */
export const openbuchRechte = pgTable(
  "openbuch_rechte",
  {
    userId: text("user_id").notNull(),
    bereich: text("bereich").$type<Bereich>().notNull(),
    stufe: text("stufe").$type<Stufe>().notNull(),
    geaendertAt: timestamp("geaendert_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bereich] })],
);

/** Rechte und Empfänger einer Einladung, `id` ist die der Einladung */
export const openbuchEinladungen = pgTable("openbuch_einladungen", {
  id: uuid("id").primaryKey(),
  rechte: jsonb("rechte").$type<Rechte>().notNull().default({}),
  email: text("email"),
  versandtAt: timestamp("versandt_at", { withTimezone: true }),
});
