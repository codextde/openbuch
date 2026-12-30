import { and, eq, like, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";
import { auftragEntwuerfe, kontaktVorschlaege, uploadLinks } from "../../db/openbuch/api.ts";
import { type ExternalReference, KI_ASSISTENT_QUELLE } from "../rechnungen/index.ts";

/*
 * Herkunft eines Entwurfs vom KI-Assistenten (#3885). Sie steht in der externen Referenz: die Quelle KI_ASSISTENT_QUELLE, die
 * kein anderer Weg vergibt, und davor in der Kennung die ID des Zugangs. Darüber legt derselbe Aufruf nichts doppelt an,
 * und ändern darf ein Zugang nur, was er selbst angelegt hat (modules/api/ki-entwuerfe.ts).
 */

type StoredReference = { [Key in keyof ExternalReference]: ExternalReference[Key] | null };

export const assistantReference = (tokenId: string, kennung: string): ExternalReference => ({
  externalSource: KI_ASSISTENT_QUELLE,
  externalId: `${tokenId}:${kennung}`,
});

const assistantTokenId = ({ externalSource, externalId }: StoredReference) =>
  externalSource === KI_ASSISTENT_QUELLE ? (externalId?.split(":", 1)[0] ?? null) : null;

export const createdByAssistant = (reference: StoredReference, tokenId: string) => assistantTokenId(reference) === tokenId;

/** Name des Assistenten, der den Beleg angelegt hat, für den Hinweis im Editor; null bei jeder anderen Herkunft */
export async function assistantName(reference: StoredReference): Promise<string | null> {
  const tokenId = assistantTokenId(reference);
  if (!tokenId) return null;
  const [token] = await db.select({ name: schema.mcpTokens.name }).from(schema.mcpTokens).where(eq(schema.mcpTokens.id, tokenId));
  return token?.name ?? null;
}

/** Was der Assistent unter einem Zugang vorbereitet hat, ändert danach der andere weiter; Festgeschriebenes bleibt, wie es ist */
export async function entwuerfeUebergeben(tx: Tx, von: string, an: string): Promise<void> {
  const { invoices, quotes, deliveryNoteDrafts } = schema;
  const eigene = (t: typeof invoices | typeof quotes | typeof deliveryNoteDrafts) =>
    and(eq(t.externalSource, KI_ASSISTENT_QUELLE), like(t.externalId, `${von}:%`));
  const externalId = (t: typeof invoices | typeof quotes | typeof deliveryNoteDrafts) => ({
    externalId: sql`${an}::text || substr(${t.externalId}, ${von.length + 1})`,
  });
  await tx
    .update(invoices)
    .set(externalId(invoices))
    .where(and(eigene(invoices), eq(invoices.status, "draft")));
  await tx
    .update(quotes)
    .set(externalId(quotes))
    .where(and(eigene(quotes), eq(quotes.status, "draft")));
  await tx.update(deliveryNoteDrafts).set(externalId(deliveryNoteDrafts)).where(eigene(deliveryNoteDrafts));
  await tx.update(auftragEntwuerfe).set({ tokenId: an }).where(eq(auftragEntwuerfe.tokenId, von));
  await tx.update(uploadLinks).set({ tokenId: an }).where(eq(uploadLinks.tokenId, von));
  await tx.update(kontaktVorschlaege).set({ tokenId: an }).where(eq(kontaktVorschlaege.tokenId, von));
}
