import type { Delivery } from "@haben/core";
import type { DeliveryNoteDocument } from "@haben/dokumente";
import { eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db, Tx } from "../../../db/index.ts";
import { activeDeliveryNote } from "../delivery-note-changes.ts";
import { deliveryVersions } from "../predecessors.ts";

/*
 * Ist die Auftragsbestätigung erst nach einem Lieferschein aus demselben Angebot entstanden, ist dessen Ware trotzdem geliefert.
 * Der Lieferschein kennt nur eigene Positionen: Er zählt an der Position der ältesten Bestätigung des Angebots mit demselben Text,
 * derselben Einheit und Artikelnummer. Was jemand im Lieferschein umgeschrieben oder ergänzt hat, zählt an keiner.
 */

type Zeile = Pick<DeliveryNoteDocument["lines"][number], "position" | "description" | "unit" | "itemNumber" | "quantity">;

const gleicheWare = (a: Zeile, b: Zeile) => a.description === b.description && a.unit === b.unit && (a.itemNumber ?? "") === (b.itemNumber ?? "");

const liste = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

type Bezug = { quoteId: string } | { confirmationId: string };

export const zuBestaetigung = (spalte: AnyPgColumn, von: Bezug) =>
  "quoteId" in von ? sql`${spalte} in (select c.id from order_confirmations c where c.quote_id = ${von.quoteId})` : eq(spalte, von.confirmationId);

/** Ids der Lieferscheine, die direkt aus dem Angebot entstanden sind, als Unterabfrage; mit `confirmationId` aus deren Angebot */
export const lieferscheineAusAngebot = (von: Bezug) =>
  sql`select l.id from openbuch_delivery_note_quotes l where l.quote_id = ${
    "quoteId" in von ? von.quoteId : sql`(select c.quote_id from order_confirmations c where c.id = ${von.confirmationId})`
  }`;

/** Je geltendem Lieferschein aus dem Angebot und Position: die der Bestätigung mit der gelieferten Menge */
async function lieferungenAusAngebot(q: Db | Tx, confirmationIds: string[]) {
  const notes = await q.execute<{ id: string; quote: string; lines: Zeile[] }>(sql`
    select n.id, a.quote_id as quote, n.document -> 'lines' as lines
      from openbuch_delivery_note_quotes a join delivery_notes n on n.id = a.id
     where a.quote_id in (select c.quote_id from order_confirmations c where c.id in (${liste(confirmationIds)})) and ${activeDeliveryNote("n")}
     order by n.created_at`);
  if (notes.length === 0) return [];
  const confirmations = await q.execute<{ id: string; quote: string; lines: Zeile[] }>(sql`
    select c.id, c.quote_id as quote, c.document -> 'lines' as lines from order_confirmations c
     where c.quote_id in (${liste([...new Set(notes.map((note) => note.quote))])}) order by c.created_at`);
  return notes
    .flatMap((note) => {
      const frei = confirmations.filter((c) => c.quote === note.quote).flatMap((c) => c.lines.map((line) => ({ confirmationId: c.id, line })));
      return note.lines.flatMap((line) => {
        const ziel = frei.find((f) => gleicheWare(f.line, line));
        if (!ziel) return [];
        // Zwei gleiche Zeilen im Lieferschein sind zwei Positionen der Bestätigung
        frei.splice(frei.indexOf(ziel), 1);
        const { confirmationId, line: bestaetigt } = ziel;
        return [{ noteId: note.id, notePosition: line.position, quantity: line.quantity, confirmationId, position: bestaetigt.position }];
      });
    })
    .filter((lieferung) => confirmationIds.includes(lieferung.confirmationId));
}

/** Ergänzt die gelieferten Mengen von `deliveredByConfirmation`, Schlüssel `${bestätigung}:${position}` */
export async function mitAngebotslieferungen(q: Db | Tx, confirmationIds: string[], delivered: Map<string, number>): Promise<Map<string, number>> {
  for (const { confirmationId, position, quantity } of await lieferungenAusAngebot(q, confirmationIds)) {
    const key = `${confirmationId}:${position}`;
    delivered.set(key, (delivered.get(key) ?? 0) + quantity);
  }
  return delivered;
}

/** Dieselben Lieferungen mit Lieferdatum und Zeitpunkt, für `deliveriesOfConfirmation` */
export async function angebotslieferungen(q: Db | Tx, confirmationId: string): Promise<Delivery[]> {
  const lieferungen = await lieferungenAusAngebot(q, [confirmationId]);
  return Promise.all(
    lieferungen.map(async ({ noteId, notePosition, position, quantity }) => {
      const [row] = await q.execute<{ versions: Delivery["versions"] }>(
        sql`select ${deliveryVersions(sql`${noteId}::uuid`, sql`${notePosition}::int`)} as versions`,
      );
      return { position, quantity, versions: row!.versions };
    }),
  );
}
