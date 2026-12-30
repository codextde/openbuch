import { eq, lte, sql } from "drizzle-orm";
import type { Archivart } from "../../../../openbuch/belegarchiv/arten.ts";
import { withActor } from "../../../db/actor.ts";
import { inBloecken } from "../../../db/in-bloecken.ts";
import { db, schema } from "../../../db/index.ts";
import { documentArchive } from "../../../db/openbuch/belegarchiv.ts";
import { lieferscheinAngebote } from "../../../db/openbuch/lieferscheine.ts";
import { invoicedByPosition } from "../confirmation-invoiced.ts";
import { billableDeliveryNotes } from "../delivery-note-billable.ts";
import { invoicesOfNotes } from "../delivery-note-billed.ts";
import { activeDeliveryNote } from "../delivery-note-changes.ts";
import { deliveredByConfirmation } from "../delivery-notes.ts";
import { listInvoices } from "../invoices.ts";
import { listQuotes } from "../quotes-read.ts";
import { archivierteBelege, legeAb } from "./belegarchiv.ts";

/* „Erledigte archivieren“: viele Belege auf einmal, bei denen nichts mehr zu tun ist */

const { orderConfirmations, deliveryNotes } = schema;

/** Was sich bis zu einem Tag ohne Nachsehen archivieren lässt: erledigt und noch nicht im Archiv */
export async function erledigteBelege(art: Archivart, bis: string, heute: string): Promise<string[]> {
  const schonDa = await archivierteBelege(art);
  return (await ERLEDIGT[art](bis, heute, schonDa)).filter((id) => !schonDa.has(id));
}

type Erledigte = (bis: string, heute: string, schonDa: ReadonlySet<string>) => Promise<string[]>;

const ERLEDIGT: Record<Archivart, Erledigte> = {
  rechnung: async (bis, heute) => (await listInvoices(heute)).filter((r) => r.status === "final" && r.open === 0 && r.issueDate <= bis).map((r) => r.id),
  angebot: async (bis, heute) => (await fertigeAngebote(heute)).filter((a) => a.issueDate <= bis).map((a) => a.id),
  auftragsbestaetigung: erledigteBestaetigungen,
  lieferschein: erledigteLieferscheine,
};

const FERTIG = new Set(["abgerechnet", "abgelehnt", "abgelaufen", "ersetzt"]);

/** Mit einem Rechnungsentwurf läuft der Auftrag noch: Die Rechnung hat dann keine Nummer */
const fertigeAngebote = async (heute: string) =>
  (await listQuotes(heute)).filter((a) => FERTIG.has(a.listStatus) && (a.invoiceId === null || a.invoiceNumber !== null));

const abgerechneteAngebote = async (heute: string) => new Set((await fertigeAngebote(heute)).filter((a) => a.listStatus === "abgerechnet").map((a) => a.id));

/** Berechnet ist eine Bestätigung am Angebot oder mit allen Mengen auf festgeschriebenen Rechnungen; ein Abschlag trägt keine Mengen */
async function erledigteBestaetigungen(bis: string, heute: string, schonDa: ReadonlySet<string>): Promise<string[]> {
  const { id, quoteId, document, issueDate } = orderConfirmations;
  const rows = await db.select({ id, quoteId, document }).from(orderConfirmations).where(lte(issueDate, bis));
  const angebote = await abgerechneteAngebote(heute);
  const erledigt: string[] = [];
  for (const row of rows.filter((r) => !schonDa.has(r.id))) {
    if (row.quoteId && angebote.has(row.quoteId)) erledigt.push(row.id);
    else {
      const { final } = await invoicedByPosition(db, row.id);
      if (final.size > 0 && row.document.lines.every((line) => (final.get(line.position) ?? 0) >= line.quantity)) erledigt.push(row.id);
    }
  }
  return erledigt;
}

/** Nicht mehr abrechenbar heißt nicht erledigt: Das Angebot kann noch offen sein, die Rechnung ein Entwurf oder erst ein Abschlag */
async function erledigteLieferscheine(bis: string, heute: string, schonDa: ReadonlySet<string>): Promise<string[]> {
  const abrechenbar = new Set((await billableDeliveryNotes()).map((n) => n.id));
  const rows = (
    await db
      .select({
        id: deliveryNotes.id,
        invoiceId: deliveryNotes.invoiceId,
        confirmationId: deliveryNotes.orderConfirmationId,
        document: deliveryNotes.document,
        gilt: sql<boolean>`${activeDeliveryNote("delivery_notes")}`,
        /** Direkt aus dem Angebot entstanden, sonst über die Bestätigung */
        direkt: lieferscheinAngebote.quoteId,
        quoteId: orderConfirmations.quoteId,
      })
      .from(deliveryNotes)
      .leftJoin(lieferscheinAngebote, eq(lieferscheinAngebote.id, deliveryNotes.id))
      .leftJoin(orderConfirmations, eq(orderConfirmations.id, deliveryNotes.orderConfirmationId))
      .where(lte(deliveryNotes.issueDate, bis))
  ).filter((r) => !abrechenbar.has(r.id) && !schonDa.has(r.id));
  const [angebote, rechnungen, geliefert] = await Promise.all([
    abgerechneteAngebote(heute),
    invoicesOfNotes(
      db,
      rows.map((r) => r.id),
    ),
    deliveredByConfirmation(db, [...new Set(rows.flatMap((r) => r.confirmationId ?? []))]),
  ]);
  const erledigt: string[] = [];
  for (const { id, invoiceId, confirmationId, document, gilt, quoteId, direkt } of rows) {
    const rechnung = rechnungen.get(id);
    if (!gilt || invoiceId || rechnung?.number || angebote.has(direkt ?? quoteId ?? "")) erledigt.push(id);
    else if (rechnung || direkt) continue;
    else if (!confirmationId) erledigt.push(id);
    else {
      const { final } = await invoicedByPosition(db, confirmationId);
      if (document.lines.every(({ position }) => (final.get(position) ?? 0) >= (geliefert.get(`${confirmationId}:${position}`) ?? 0))) erledigt.push(id);
    }
  }
  return erledigt;
}

/** Archiviert, was bis zu einem Tag erledigt ist, und liefert, wie viele es waren */
export async function erledigteArchivieren(actor: string, art: Archivart, bis: string, heute: string): Promise<number> {
  const ids = await erledigteBelege(art, bis, heute);
  await withActor(actor, (tx) => inBloecken(ids, (block) => legeAb(tx, art, block, null).returning({ id: documentArchive.id })));
  return ids.length;
}
