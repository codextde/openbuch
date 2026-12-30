import { integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import type { FirmenAngaben } from "../../../openbuch/firmen/angaben.ts";

const zeit = (name: string) => timestamp(name, { withTimezone: true });

export type FirmenStand = "bestellt" | "bereit" | "aktiv" | "archiviert";

/** Alle Firmen der Installation, gefüllt nur in der Zentrale (drizzle-openbuch/firmen_0001_firmen.sql) */
export const openbuchFirmen = pgTable("openbuch_firmen", {
  nr: integer("nr").primaryKey(),
  kennung: text("kennung").notNull(),
  name: text("name").notNull(),
  farbe: text("farbe"),
  stand: text("stand").$type<FirmenStand>().notNull().default("bestellt"),
  angaben: jsonb("angaben").$type<FirmenAngaben>(),
  fehler: text("fehler"),
  angelegtVon: text("angelegt_von"),
  angelegtAm: zeit("angelegt_am").notNull().defaultNow(),
  archiviertAm: zeit("archiviert_am"),
});

export const openbuchFirmenZugaenge = pgTable(
  "openbuch_firmen_zugaenge",
  { userId: text("user_id").notNull(), firma: integer("firma").notNull(), seit: zeit("seit").notNull().defaultNow() },
  (t) => [primaryKey({ columns: [t.userId, t.firma] })],
);

/** In jeder Firma: welche Sitzungen aus der Zentrale dort schon als Anmeldung zählen */
export const openbuchFirmenSitzungen = pgTable("openbuch_firmen_sitzungen", {
  sitzung: text("sitzung").primaryKey(),
  userId: text("user_id").notNull(),
  at: zeit("at").notNull().defaultNow(),
});
