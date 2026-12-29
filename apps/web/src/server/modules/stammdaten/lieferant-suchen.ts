import {
  aktiveBankverbindungen,
  type GelesenerLieferant,
  jeSchluessel,
  kontaktwege,
  lieferantErkennen,
  type LieferantTreffer,
  namensschluessel,
  splitEmails,
} from "@haben/core";
import { and, eq, isNull } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { kontaktAliase } from "../../db/openbuch/kontakte.ts";
import { alleKontaktangaben } from "./kontaktangaben.ts";

/** Der Lieferant unter den aktiven Kontakten mit dieser Rolle, zu dem die gelesenen Angaben passen, oder mehrere zur Wahl */
export async function lieferantSuchen(q: Db | Tx, gelesen: GelesenerLieferant): Promise<{ treffer: LieferantTreffer | null; zurWahl: LieferantTreffer[] }> {
  const { contacts } = schema;
  const lieferanten = await q
    .select()
    .from(contacts)
    .where(and(eq(contacts.isSupplier, true), isNull(contacts.archivedAt)));
  if (lieferanten.length === 0) return { treffer: null, zurWahl: [] };
  const angaben = await alleKontaktangaben(q);
  const aliase = jeSchluessel(await q.select().from(kontaktAliase), (a) => a.contactId);
  return lieferantErkennen(
    gelesen,
    lieferanten
      .filter((k) => !angaben.get(k.id)?.systemkontakt)
      .map((k) => ({
        id: k.id,
        name: k.name,
        aliase: (aliase.get(k.id) ?? []).map((a) => a.schluessel),
        ustId: k.ustId,
        steuernummer: angaben.get(k.id)?.steuernummer ?? "",
        ibans: aktiveBankverbindungen(k).map((b) => b.iban),
        emails: kontaktwege(k).flatMap((weg) => (weg.art === "email" ? splitEmails(weg.wert) : [])),
        plz: [k.plz],
      })),
  );
}

/** Merkt sich, dass `name` auf Rechnungen dieses Lieferanten steht; heißt der Kontakt selbst so, ist nichts zu merken */
export async function lieferantennameLernen(tx: Tx, contactId: string, name: string): Promise<void> {
  const schluessel = namensschluessel(name);
  const [kontakt] = await tx.select({ name: schema.contacts.name }).from(schema.contacts).where(eq(schema.contacts.id, contactId));
  if (!schluessel || !kontakt || namensschluessel(kontakt.name) === schluessel) return;
  await tx
    .insert(kontaktAliase)
    .values({ contactId, name: name.trim().slice(0, 200), schluessel })
    .onConflictDoNothing();
}

export async function lieferantennameVergessen(tx: Tx, contactId: string, name: string): Promise<void> {
  await tx.delete(kontaktAliase).where(and(eq(kontaktAliase.contactId, contactId), eq(kontaktAliase.schluessel, namensschluessel(name))));
}
