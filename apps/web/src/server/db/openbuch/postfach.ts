import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

/** Zusatz zum Postfach für Belege, eine Zeile (drizzle-openbuch/mobil_0002_postfach.sql) */
export const openbuchPostfach = pgTable("openbuch_postfach", {
  id: integer("id").primaryKey().default(1),
  /** Leer: noch keine Adresse für Lieferanten eingetragen */
  adresse: text("adresse").notNull().default(""),
  rueckmeldung: boolean("rueckmeldung").notNull().default(false),
});
