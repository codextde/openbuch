import type { Cents, PfaendungArt } from "@haben/core";
import { bigint, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "../schema.ts";

const cents = (name: string) => bigint(name, { mode: "number" }).$type<Cents>();

/** Lohnpfändungen, Abtretungen und Insolvenz je Person (drizzle-openbuch/lohn-b_0002_pfaendungen.sql, lohn-b_0003_pfaendung_rang.sql) */
export const pfaendungen = pgTable("openbuch_pfaendungen", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  art: text("art").$type<PfaendungArt>().notNull(),
  glaeubiger: text("glaeubiger").notNull(),
  aktenzeichen: text("aktenzeichen").notNull().default(""),
  /** Bestimmt den Rang; bei einer Abtretung der Tag des Vertrags */
  zugestelltAm: date("zugestellt_am", { mode: "string" }).notNull(),
  /** Uhrzeit HH:MM, nötig nur bei mehreren am selben Tag; leer, wenn unbekannt */
  zugestelltUm: text("zugestellt_um").notNull().default(""),
  /** Erster und letzter Lohn, der betroffen ist, als Monatserster */
  ab: date("ab", { mode: "string" }).notNull(),
  bis: date("bis", { mode: "string" }),
  /** Ganze Forderung mit Zinsen und Kosten; null ohne Grenze */
  forderung: cents("forderung"),
  unterhaltspflichten: integer("unterhaltspflichten").notNull().default(0),
  freibetrag: cents("freibetrag"),
  betrag: cents("betrag"),
  iban: text("iban").notNull().default(""),
  zweck: text("zweck").notNull().default(""),
  /** Erklärung als Drittschuldner abgegeben (§ 840 ZPO) */
  erklaertAm: date("erklaert_am", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
