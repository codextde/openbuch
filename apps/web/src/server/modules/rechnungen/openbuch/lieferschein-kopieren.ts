import { eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { heutigerKontakt } from "../../../db/openbuch/kontakte.ts";
import { uebernommenesMarkenprofil } from "../beleg-markenprofil.ts";
import { DeliveryNoteError } from "../delivery-note-error.ts";
import { createFreeDeliveryNoteDraft } from "../delivery-notes.ts";
import { recipientFrom } from "../delivery-notes-free.ts";
import { ohneWertePflichtfelder } from "../pflichtfeld-pruefung.ts";

/** Beschreibung ohne den Zusatz des Lieferscheins, etwa Seriennummern: Die nächste Lieferung hat ihre eigenen */
const ohneZusatz = (detail = "", zusatz = "") => (zusatz && detail.endsWith(zusatz) ? detail.slice(0, -zusatz.length).trim() : detail);

/**
 * Festgeschriebenen Lieferschein kopieren: ein freier Entwurf mit Empfänger, Lieferanschrift und Positionen, geliefert heute. Der
 * Bezug zu Auftragsbestätigung, Angebot oder Rechnung bleibt weg, sonst zählte dieselbe Menge dort ein zweites Mal als geliefert.
 */
export async function lieferscheinKopieren(actor: string, id: string, today: string): Promise<{ id: string }> {
  const table = schema.deliveryNotes;
  const [note] = await db
    .select({ document: table.document, contactId: heutigerKontakt(table.id, table.contactId) })
    .from(table)
    .where(eq(table.id, id));
  if (!note) throw new DeliveryNoteError("Lieferschein nicht gefunden.");
  const { buyer, deliveryAddress = null, lines, seller, title = null } = note.document;
  const { id: kopie } = await createFreeDeliveryNoteDraft(actor, today, {
    ...(note.contactId ? { contactId: note.contactId } : { recipient: recipientFrom(buyer) }),
    deliveryAddress,
    title,
    letterheadProfileId: await uebernommenesMarkenprofil(db, { letterheadProfileId: null, seller }),
    lines: await ohneWertePflichtfelder(
      db,
      lines.map((line) => ({
        description: line.description,
        detail: ohneZusatz(line.detail, line.addedDetail),
        itemNumber: line.itemNumber ?? "",
        quantity: line.quantity,
        unit: line.unit,
        heading: line.heading ?? "",
        textAfter: line.textAfter ?? "",
        subtotalAfter: line.subtotalAfter ?? false,
      })),
    ),
  });
  return { id: kopie };
}
