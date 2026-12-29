import { and, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { ensureTags } from "./tags.ts";

const ct = schema.contactTags;

/** Gibt allen Kontakten diese Tags dazu, fehlende entstehen; zurück kommen die Kontakte, an denen einer neu ist */
export async function tagsHinzufuegen(tx: Tx, contactIds: readonly string[], names: readonly string[]): Promise<string[]> {
  const tags = await ensureTags(tx, names);
  if (tags.length === 0 || contactIds.length === 0) return [];
  const neu = await tx
    .insert(ct)
    .select(
      tx
        .select({
          id: sql<string>`gen_random_uuid()`.as("id"),
          contactId: schema.contacts.id,
          tagId: schema.tags.id,
          createdAt: sql<Date>`now()`.as("created_at"),
        })
        .from(schema.contacts)
        .innerJoin(
          schema.tags,
          inArray(
            schema.tags.id,
            tags.map((tag) => tag.id),
          ),
        )
        .where(inArray(schema.contacts.id, [...contactIds])),
    )
    .onConflictDoNothing()
    .returning({ contactId: ct.contactId });
  return [...new Set(neu.map((zeile) => zeile.contactId))];
}

export async function tagsEntfernen(tx: Tx, contactIds: readonly string[], tagIds: readonly string[]): Promise<string[]> {
  if (tagIds.length === 0 || contactIds.length === 0) return [];
  const weg = await tx
    .delete(ct)
    .where(and(inArray(ct.contactId, [...contactIds]), inArray(ct.tagId, [...tagIds])))
    .returning({ contactId: ct.contactId });
  return [...new Set(weg.map((zeile) => zeile.contactId))];
}
