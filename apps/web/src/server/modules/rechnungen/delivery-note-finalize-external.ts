import { and, eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { DeliveryNoteError, DeliveryNoteLockedError } from "./delivery-note-error.ts";
import { getDeliveryNote } from "./delivery-notes-read.ts";
import { finalizeDeliveryNote } from "./delivery-notes.ts";
import { KI_ASSISTENT_QUELLE } from "./external-reference.ts";
import { ALLE_QUELLEN, quellePasst } from "../../../lib/token-quelle.ts";

/*
 * Festschreiben eines Lieferschein-Entwurfs über die REST-API (#3646), etwa aus einer Warenwirtschaft, die nach der
 * Rechnung das Paket packt. Wie beim Rechnungsentwurf (external-finalize.ts) nur Entwürfe der einen Quelle, für die das
 * Token in Haben freigegeben ist, mit und ohne Rechnung. Storno und Korrektur (ein Korrekturentwurf trägt keine externe
 * Referenz) bleiben in Haben, ebenso das Festschreiben zu einer stornierten Rechnung: Dort soll ein Mensch entscheiden,
 * ob noch geliefert wird. Gebucht wird nichts.
 *
 * Quelle und Rechnung eines Lieferscheins ändern sich nie; den Inhalt prüft finalizeDeliveryNote unter der Sperre, das
 * Storno der Rechnung assertNichtStorniert in derselben Transaktion.
 */

export type ExternalDeliveryFinalizeResult =
  | { ok: true; finalized: boolean }
  | { ok: false; code: "not_found" | "forbidden" | "unprocessable"; message: string };

const refused = (code: "not_found" | "forbidden" | "unprocessable", message: string): ExternalDeliveryFinalizeResult => ({ ok: false, code, message });

/**
 * Die Sperre auf die Rechnung wartet auf ein laufendes Storno (cancelInvoice sperrt sie zuerst) und hält ein neues auf,
 * bis der Lieferschein festgeschrieben ist
 */
async function assertNichtStorniert(tx: Tx, invoiceId: string) {
  const inv = schema.invoices;
  await tx.select({ id: inv.id }).from(inv).where(eq(inv.id, invoiceId)).for("key share");
  const [storno] = await tx
    .select({ id: inv.id })
    .from(inv)
    .where(and(eq(inv.correctsId, invoiceId), eq(inv.kind, "storno"), eq(inv.status, "final")))
    .limit(1);
  if (storno) throw new DeliveryNoteError("Die Rechnung ist storniert. Den Lieferschein dazu schreibst du nur in Haben fest.");
}

/** Idempotent: Ein festgeschriebener Lieferschein bleibt, wie er ist, auch wenn ein gleichzeitiger Aufruf schneller war */
export async function finalizeExternalDeliveryNote(actor: string, id: string, source: string): Promise<ExternalDeliveryFinalizeResult> {
  const note = await getDeliveryNote(id);
  if (!note) return refused("not_found", "Lieferschein nicht gefunden.");
  if (!note.externalSource && source !== ALLE_QUELLEN) {
    return refused("unprocessable", "Über die API werden nur Lieferscheine mit externer Referenz (externalSource) festgeschrieben.");
  }
  if (!quellePasst(source, note.externalSource)) {
    return refused("forbidden", `Dieses Token darf nur Lieferscheine der Quelle „${source}“ festschreiben, dieser kommt aus „${note.externalSource}“.`);
  }
  if (note.replaces) return refused("unprocessable", "Die Korrektur eines Lieferscheins schreibst du nur in Haben fest.");
  if (note.status !== "draft") return { ok: true, finalized: false };
  if (note.externalSource === KI_ASSISTENT_QUELLE) return refused("unprocessable", "Entwürfe eines KI-Assistenten schreibt nur ein Mensch in Haben fest.");
  const invoiceId = note.invoice?.id;
  try {
    await finalizeDeliveryNote(actor, id, undefined, invoiceId ? (tx) => assertNichtStorniert(tx, invoiceId) : undefined);
  } catch (error) {
    if (error instanceof DeliveryNoteLockedError) return { ok: true, finalized: false };
    if (error instanceof DeliveryNoteError) return refused("unprocessable", error.message);
    throw error;
  }
  return { ok: true, finalized: true };
}
