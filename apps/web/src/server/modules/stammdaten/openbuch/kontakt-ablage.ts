import { and, eq, isNull, or, sql } from "drizzle-orm";
import { likePattern, unaccentIlike } from "../../../../lib/search.ts";
import { db, schema } from "../../../db/index.ts";
import { sha256Of } from "../../../storage.ts";

/* Unterlagen am Kontakt ablegen, ohne seine ID zu kennen: der Kurzbefehl auf dem iPhone fragt nur nach Name oder Nummer */

type Treffer = { id: string; name: string };

/** Kontakte zu einer Kunden- oder Lieferantennummer oder dem genauen Namen, sonst zu einem Teil des Namens; höchstens zwei, ohne archivierte */
export async function kontakteZurAblage(eingabe: string): Promise<Treffer[]> {
  const c = schema.contacts;
  const text = eingabe.trim();
  const gleich = (feld: typeof c.name | typeof c.kundennummer | typeof c.lieferantennummer) => eq(sql`lower(${feld})`, text.toLowerCase());
  const suche = (passt: ReturnType<typeof or>) =>
    db
      .select({ id: c.id, name: c.name })
      .from(c)
      .where(and(isNull(c.archivedAt), passt))
      .limit(2);
  const genau = await suche(or(gleich(c.kundennummer), gleich(c.lieferantennummer), gleich(c.name)));
  return genau.length > 0 ? genau : suche(or(unaccentIlike(c.name, likePattern(text))));
}

/** ID der Unterlage mit genau dieser Datei am Kontakt */
export async function vorhandeneUnterlage(contactId: string, bytes: Uint8Array): Promise<string | null> {
  const f = schema.contactFiles;
  const [datei] = await db
    .select({ id: f.id })
    .from(f)
    .where(and(eq(f.contactId, contactId), eq(f.sha256, sha256Of(bytes))));
  return datei?.id ?? null;
}
