import { and, lte, sql } from "drizzle-orm";
import type { Archivart } from "../../../../openbuch/belegarchiv/arten.ts";
import { withActor } from "../../../db/actor.ts";
import { inBloecken } from "../../../db/in-bloecken.ts";
import { db, schema } from "../../../db/index.ts";
import { documentArchive } from "../../../db/openbuch/belegarchiv.ts";
import { billableDeliveryNotes } from "../delivery-note-billable.ts";
import { listInvoices } from "../invoices.ts";
import { listQuotes } from "../quotes-read.ts";
import { archivierteBelege, legeAb } from "./belegarchiv.ts";

/* „Erledigte archivieren“: viele Belege auf einmal, bei denen nichts mehr zu tun ist */

const { orderConfirmations, deliveryNotes } = schema;

/** Was sich bis zu einem Tag ohne Nachsehen archivieren lässt: erledigt und noch nicht im Archiv */
export async function erledigteBelege(art: Archivart, bis: string, heute: string): Promise<string[]> {
  const schonDa = await archivierteBelege(art);
  return (await erledigte(art, bis, heute)).filter((id) => !schonDa.has(id));
}

async function erledigte(art: Archivart, bis: string, heute: string): Promise<string[]> {
  switch (art) {
    case "rechnung":
      return (await listInvoices(heute)).filter((r) => r.status === "final" && r.open === 0 && r.issueDate <= bis).map((r) => r.id);
    case "angebot": {
      const fertig = new Set(["abgerechnet", "abgelehnt", "abgelaufen", "ersetzt"]);
      return (await listQuotes(heute)).filter((a) => fertig.has(a.listStatus) && a.issueDate <= bis).map((a) => a.id);
    }
    case "auftragsbestaetigung": {
      const berechnet = sql`exists (select 1 from invoices i where i.status = 'final' and i.kind = 'rechnung'
        and (i.order_confirmation_id = order_confirmations.id or i.quote_id = order_confirmations.quote_id)
        and not exists (select 1 from invoices s where s.corrects_id = i.id and s.kind = 'storno' and s.status = 'final'))`;
      const rows = await db
        .select({ id: orderConfirmations.id })
        .from(orderConfirmations)
        .where(and(lte(orderConfirmations.issueDate, bis), berechnet));
      return rows.map((r) => r.id);
    }
    case "lieferschein": {
      const offen = new Set((await billableDeliveryNotes()).map((n) => n.id));
      const rows = await db.select({ id: deliveryNotes.id }).from(deliveryNotes).where(lte(deliveryNotes.issueDate, bis));
      return rows.map((r) => r.id).filter((id) => !offen.has(id));
    }
  }
}

/** Archiviert, was bis zu einem Tag erledigt ist, und liefert, wie viele es waren */
export async function erledigteArchivieren(actor: string, art: Archivart, bis: string, heute: string): Promise<number> {
  const ids = await erledigteBelege(art, bis, heute);
  await withActor(actor, (tx) => inBloecken(ids, (block) => legeAb(tx, art, block, null).returning({ id: documentArchive.id })));
  return ids.length;
}
