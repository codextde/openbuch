import type { Cents } from "@haben/core";
import { bigint, date, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees, vehicles } from "../schema.ts";

/* Angaben zum Firmenwagen für die Lohnsteuer-Prüfung (drizzle-openbuch/recht-2027_0001_fahrzeugangaben.sql); `id` ist die des Fahrzeugs */

export const fahrzeugangaben = pgTable("openbuch_fahrzeugangaben", {
  id: uuid("id")
    .primaryKey()
    .references(() => vehicles.id, { onDelete: "cascade" }),
  /** Fahrzeug-Identifizierungsnummer, Feld E der Zulassungsbescheinigung Teil I */
  fin: text("fin").notNull(),
  /** Feld 5 der Zulassungsbescheinigung Teil I */
  fahrzeugart: text("fahrzeugart").notNull().default(""),
  /** Feld 10: Schlüssel des Kraftfahrt-Bundesamts */
  kraftstoffcode: text("kraftstoffcode").notNull().default(""),
  erstzulassung: date("erstzulassung", { mode: "string" }),
  besitzAb: date("besitz_ab", { mode: "string" }),
  anschaffung: text("anschaffung", { enum: ["sonstiges", "kauf", "leasing", "miete"] })
    .notNull()
    .default("sonstiges"),
  /** Bruttolistenpreis bei der Erstzulassung */
  listenpreis: bigint("listenpreis", { mode: "number" }).$type<Cents>(),
  akku: text("akku").notNull().default(""),
  reichweite: integer("reichweite"),
  co2: integer("co2"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Wer den Wagen von wann bis wann fährt; ein Wechsel ist eine neue Zeile, damit die Fahrten früherer Jahre bei ihrem Fahrer bleiben */
export const fahrzeugfahrer = pgTable("openbuch_fahrzeugfahrer", {
  id: uuid("id").primaryKey().defaultRandom(),
  vehicleId: uuid("vehicle_id")
    .notNull()
    .references(() => vehicles.id, { onDelete: "cascade" }),
  fahrerId: uuid("fahrer_id")
    .notNull()
    .references(() => employees.id),
  von: date("von", { mode: "string" }).notNull(),
  /** Letzter Tag, leer ohne Ende */
  bis: date("bis", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
