import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { mcpTokens } from "../schema.ts";

/* Tabellen von OpenBuch zu API, Webhooks und Tokens; angelegt in drizzle-openbuch/api_*.sql */

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Antworten auf Aufrufe mit Idempotency-Key, für einen Tag; `status` leer = der Aufruf läuft noch */
export const apiWiederholungen = pgTable(
  "openbuch_api_wiederholungen",
  {
    tokenId: uuid("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    schluessel: text("schluessel").notNull(),
    /** SHA-256 über Methode, Pfad und Body */
    anfrage: text("anfrage").notNull(),
    status: integer("status"),
    antwort: jsonb("antwort").$type<unknown>(),
    location: text("location"),
    createdAt: zeit("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.schluessel] }), index("openbuch_api_wiederholungen_alter").on(t.createdAt)],
);
