import { quoteDecisionProblem } from "@haben/core";
import { and, asc, eq, or } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { lieferscheinAngebote } from "../../db/openbuch/lieferscheine.ts";
import { melden } from "../webhooks/index.ts";
import { activeDeliveryNote } from "./delivery-note-changes.ts";
import { storeQuoteChoices } from "./quote-choices.ts";
import { QuoteError } from "./quote-error.ts";
import { lockQuote } from "./quote-lock.ts";

/**
 * Nummer eines festgeschriebenen Lieferscheins zum Angebot oder zu seiner Auftragsbestätigung (#2479), sonst null. Ein stornierter
 * oder ersetzter hält die Antwort nicht mehr fest (#2711): Er zählt auch nicht mehr als geliefert.
 */
async function deliveredNote(tx: Tx, quoteId: string): Promise<string | null> {
  const notes = schema.deliveryNotes;
  const [row] = await tx
    .select({ number: notes.number })
    .from(notes)
    .leftJoin(schema.orderConfirmations, eq(schema.orderConfirmations.id, notes.orderConfirmationId))
    .leftJoin(lieferscheinAngebote, eq(lieferscheinAngebote.id, notes.id))
    .where(and(or(eq(schema.orderConfirmations.quoteId, quoteId), eq(lieferscheinAngebote.quoteId, quoteId)), activeDeliveryNote("delivery_notes")))
    .orderBy(asc(notes.createdAt))
    .limit(1);
  return row?.number ?? null;
}

/**
 * Antwort des Kunden festhalten oder zurücknehmen; nicht mehr, sobald eine Rechnung daraus entstanden ist. Mit der Annahme
 * die Auswahl optionaler und alternativer Positionen (`choices`, Positionsnummern), ohne Annahme fällt sie weg. Ist zum
 * Auftrag schon ein Lieferschein festgeschrieben, bleibt „angenommen“ (#2479).
 */
export async function setQuoteDecision(actor: string, id: string, decision: "angenommen" | "abgelehnt" | null, choices: number[] | null = null): Promise<void> {
  await withActor(actor, (tx) => decideInTx(tx, id, decision, choices));
}

/** Wie setQuoteDecision in der Transaktion des Aufrufers, für die Antwort im Kundenportal */
export async function decideInTx(tx: Tx, id: string, decision: "angenommen" | "abgelehnt" | null, choices: number[] | null = null): Promise<void> {
  const quote = await lockQuote(tx, id);
  const problem = quoteDecisionProblem(quote, decision);
  if (problem) throw new QuoteError(problem);
  if (quote.decision === "angenommen" && decision !== "angenommen") {
    const note = await deliveredNote(tx, id);
    if (note) throw new QuoteError(`Zum Auftrag ist Lieferschein ${note} festgeschrieben; die Antwort „angenommen“ bleibt deshalb.`);
  }
  await tx
    .update(schema.quotes)
    .set({ decision, decidedAt: decision ? new Date() : null, updatedAt: new Date() })
    .where(eq(schema.quotes.id, id));
  if (decision !== "angenommen") await storeQuoteChoices(tx, id, []);
  else if (choices) await storeQuoteChoices(tx, id, choices);
  if (decision && decision !== quote.decision) await melden(tx, decision === "angenommen" ? "angebot.angenommen" : "angebot.abgelehnt", id);
}
