import { eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { schema, type Db, type Tx } from "../../../db/index.ts";
import { angebotZumLieferschein, setzeLieferscheinAngebot, setzeLieferscheinangaben } from "../../../db/openbuch/lieferscheine.ts";
import { standardTexte } from "../../stammdaten/index.ts";
import { uebernommenesMarkenprofil } from "../beleg-markenprofil.ts";
import { DeliveryNoteError } from "../delivery-note-error.ts";
import { freeLines, recipientFrom } from "../delivery-notes-free.ts";
import { acceptedQuote, orderReferencesOf } from "../order-documents.ts";
import { orderLines } from "../quote-calculation.ts";

/*
 * Lieferschein direkt aus dem angenommenen Angebot: ein freier Entwurf mit den gewählten Positionen ohne Preise, der sein Angebot
 * nennt. Abgerechnet wird am Angebot. Wer Teillieferungen gegen den Auftrag abgleichen will, bestätigt ihn; dann entsteht der
 * Lieferschein an der Auftragsbestätigung.
 */

export async function createQuoteDeliveryNoteDraft(actor: string, quoteId: string, today: string): Promise<{ id: string }> {
  return withActor(actor, async (tx) => {
    const { quote, lines, choices } = await acceptedQuote(quoteId, tx);
    const [bestaetigung] = await tx
      .select({ number: schema.orderConfirmations.number })
      .from(schema.orderConfirmations)
      .where(eq(schema.orderConfirmations.quoteId, quoteId))
      .limit(1);
    if (bestaetigung) throw new DeliveryNoteError(`Zum Angebot gibt es Auftragsbestätigung ${bestaetigung.number}; lege den Lieferschein dort an.`);
    const { kopf, fuss } = await standardTexte("lieferschein", quote.seller.profil?.id, tx);
    const [row] = await tx
      .insert(schema.deliveryNoteDrafts)
      .values({
        ...(quote.contactId ? { contactId: quote.contactId } : { recipient: recipientFrom(quote.buyer) }),
        issueDate: today,
        deliveryDate: quote.serviceTo ?? quote.serviceFrom ?? today,
        intro: kopf,
        note: fuss,
        deliveryAddress: quote.deliveryAddress,
        lines: await freeLines(tx, orderLines(lines, choices)),
      })
      .returning({ id: schema.deliveryNoteDrafts.id });
    await setzeLieferscheinAngebot(tx, row!.id, quoteId);
    await setzeLieferscheinangaben(tx, row!.id, { letterheadProfileId: (await uebernommenesMarkenprofil(tx, quote)) ?? null });
    return row!;
  });
}

/** Bezug, Absender, Sprache und Gliederung vom Angebot des Lieferscheins; null ohne eines */
export async function angebotsbezug(q: Db | Tx, deliveryNoteId: string) {
  const quoteId = await angebotZumLieferschein(q, deliveryNoteId);
  if (!quoteId) return null;
  const [quote] = await q.select().from(schema.quotes).where(eq(schema.quotes.id, quoteId));
  if (!quote?.number || !quote.seller) return null;
  const { number, issueDate, seller, language, groupedNumbering, serviceFrom, serviceTo, contactId, buyer } = quote;
  return { number, issueDate, seller, language, groupedNumbering, serviceFrom, serviceTo, contactId, buyer, references: orderReferencesOf(quote) };
}

/** Vor dem Festschreiben: Nach zurückgenommener Annahme entsteht kein Lieferschein mehr, wie an der Auftragsbestätigung */
export async function pruefeAngebotsannahme(tx: Tx, deliveryNoteId: string): Promise<void> {
  const quoteId = await angebotZumLieferschein(tx, deliveryNoteId);
  if (!quoteId) return;
  const [quote] = await tx.select({ decision: schema.quotes.decision }).from(schema.quotes).where(eq(schema.quotes.id, quoteId)).for("share");
  if (quote?.decision !== "angenommen") throw new DeliveryNoteError("Das Angebot zum Lieferschein ist nicht mehr angenommen.");
}
