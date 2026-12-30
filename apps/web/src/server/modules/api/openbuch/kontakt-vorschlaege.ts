import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { kontaktVorschlaege as t } from "../../../db/openbuch/api.ts";
import { contactSchema, getContact, updateContact, type Contact } from "../../stammdaten/index.ts";
import { UserError } from "../../../errors.ts";
import { kontaktMit } from "../contacts.ts";
import { pruefe } from "./ki-aufruf.ts";

/*
 * E-Mail und Anschrift eines Kontakts ändert der KI-Assistent nicht selbst: Dorthin gehen Rechnungen und Mahnungen, und was
 * er liest, etwa ein Beleg oder eine Mail, kann ihn dazu anstiften. Er schlägt die Änderung vor, übernommen wird sie in der App.
 */

export const VORSCHLAG_FELDER = { email: "E-Mail", adresszusatz: "Adresszusatz", strasse: "Straße", plz: "PLZ", ort: "Ort", land: "Land" } as const;
type Feld = keyof typeof VORSCHLAG_FELDER;
export type KontaktFelder = Partial<Record<Feld, string>>;

const offen = isNull(t.entschiedenAt);

/** Vorgeschlagene Felder, die am Kontakt noch anders stehen */
const unterschiede = (kontakt: Contact, felder: KontaktFelder) =>
  (Object.keys(VORSCHLAG_FELDER) as Feld[]).flatMap((feld) => {
    const neu = felder[feld];
    return neu === undefined || neu === kontakt[feld] ? [] : [{ feld, name: VORSCHLAG_FELDER[feld], bisher: kontakt[feld], neu }];
  });

/** Merkt die Änderung vor, zusammen mit dem, was derselbe Zugang zu diesem Kontakt schon vorgeschlagen hat; liefert die Felder, die sich änderten */
export async function kontaktVorschlagen(actor: string, tokenId: string, kontakt: Contact, felder: KontaktFelder): Promise<Feld[]> {
  const neu = unterschiede(kontakt, felder);
  if (neu.length === 0) return [];
  pruefe(contactSchema, kontaktMit(kontakt, felder));
  const werte = Object.fromEntries(neu.map(({ feld, neu: wert }) => [feld, wert]));
  await withActor(actor, (tx) =>
    tx
      .insert(t)
      .values({ tokenId, contactId: kontakt.id, felder: werte })
      .onConflictDoUpdate({
        target: [t.tokenId, t.contactId],
        targetWhere: offen,
        set: { felder: sql`${t.felder} || excluded.felder`, updatedAt: new Date() },
      }),
  );
  return neu.map(({ feld }) => feld);
}

/** Offene Vorschläge, der jüngste zuerst; mit contactId nur zu diesem Kontakt, nie zu einem archivierten oder zusammengeführten */
export async function kontaktVorschlaege(contactId?: string) {
  const rows = await db
    .select({ id: t.id, felder: t.felder, kontakt: schema.contacts, assistent: schema.mcpTokens.name, updatedAt: t.updatedAt })
    .from(t)
    .innerJoin(schema.contacts, eq(schema.contacts.id, t.contactId))
    .innerJoin(schema.mcpTokens, eq(schema.mcpTokens.id, t.tokenId))
    .where(and(offen, isNull(schema.contacts.archivedAt), contactId ? eq(t.contactId, contactId) : undefined))
    .orderBy(desc(t.updatedAt), t.id);
  return rows.flatMap(({ id, felder, kontakt, assistent, updatedAt }) => {
    const aenderungen = unterschiede(kontakt, felder);
    return aenderungen.length === 0 ? [] : [{ id, contactId: kontakt.id, kontakt: kontakt.name, assistent, geaendertAm: updatedAt.toISOString(), aenderungen }];
  });
}

/**
 * Übernimmt den Vorschlag oder verwirft ihn; ein schon entschiedener bleibt, wie er ist. `geaendertAm` ist der Stand, den der
 * Nutzer vor sich hatte: Hat der Assistent seinen Vorschlag seitdem geändert, gilt der Klick ihm nicht.
 */
export async function kontaktVorschlagEntscheiden(
  actor: string,
  { id, geaendertAm, uebernehmen }: { id: string; geaendertAm: string; uebernehmen: boolean },
): Promise<void> {
  await withActor(actor, async (tx) => {
    const [vorschlag] = await tx
      .update(t)
      .set({ entschiedenAt: new Date(), uebernommen: uebernehmen })
      .where(and(eq(t.id, id), offen, sql`date_trunc('milliseconds', ${t.updatedAt}) = ${geaendertAm}::timestamptz`))
      .returning();
    if (!vorschlag) throw new UserError("Diesen Vorschlag gibt es so nicht mehr. Lade die Seite neu.");
    if (!uebernehmen) return;
    const kontakt = (await getContact(vorschlag.contactId))?.contact;
    if (!kontakt) throw new UserError("Kontakt nicht gefunden.");
    await updateContact(actor, kontakt.id, contactSchema.parse(kontaktMit(kontakt, vorschlag.felder)), undefined, [], kontakt.version, tx);
  });
}
