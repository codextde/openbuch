import { asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { firstHits, searchPart } from "../../db/search-parts.ts";
import { suchfelder, trifft } from "./openbuch/serien-suche.ts";

export interface RecurringInvoiceHit {
  id: string;
  name: string;
  customer: string;
  recurrence: string;
  nextDate: string;
  active: boolean;
  lastError: string | null;
}

/** Wiederkehrende Rechnungen für die Befehlspalette (#617): Name, Kunde, Texte, Intervall und Betrag (openbuch/serien-suche.ts) */
export function recurringInvoicesPart(query: string, limit: number) {
  const ri = schema.recurringInvoices;
  return searchPart(
    {
      id: ri.id,
      name: ri.name,
      customer: schema.contacts.name,
      ...suchfelder(query),
      nextDate: ri.nextDate,
      active: ri.active,
      lastError: ri.lastError,
    },
    (fields) => db.select(fields).from(ri).innerJoin(schema.contacts, eq(schema.contacts.id, ri.contactId)).orderBy(asc(ri.name)),
    (rows): { hits: RecurringInvoiceHit[]; more: boolean } => {
      const treffer = rows.filter(trifft(query));
      return firstHits(
        treffer.map(({ id, name, customer, recurrence, nextDate, active, lastError }) => ({ id, name, customer, recurrence, nextDate, active, lastError })),
        limit,
      );
    },
  );
}
