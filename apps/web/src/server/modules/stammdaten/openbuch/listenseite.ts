import { inArray } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { type Article, artikelspalten } from "../../../db/openbuch/artikel.ts";
import type { Contact } from "../contacts.ts";

/* Stammdaten für eine Seite der REST-API: erst die IDs in SQL gewählt, dann nur diese vollständig; Reihenfolge beliebig */

export const contactsByIds = (ids: readonly string[]): Promise<Contact[]> =>
  db
    .select()
    .from(schema.contacts)
    .where(inArray(schema.contacts.id, [...ids]));

export const articlesByIds = (ids: readonly string[]): Promise<Article[]> =>
  db
    .select(artikelspalten)
    .from(schema.articles)
    .where(inArray(schema.articles.id, [...ids]));
