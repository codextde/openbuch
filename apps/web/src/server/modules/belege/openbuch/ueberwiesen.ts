import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { ueberweisungen } from "../../../db/openbuch/zahlungen.ts";
import { DocumentError } from "../document-error.ts";

/*
 * Ein Beleg, der vor dem Buchen überwiesen wurde, verschwindet nicht: Das Geld ist unterwegs, und die Überweisung nennt ihn.
 * Was nur vorbereitet ist, geht mit dem gelöschten Beleg.
 */

async function schonErzeugt(tx: Tx, ids: readonly string[]): Promise<boolean> {
  const i = schema.sepaTransferItems;
  const [zeile] = await tx
    .select({ id: i.id })
    .from(i)
    .where(inArray(i.documentId, [...ids]))
    .limit(1);
  return zeile !== undefined;
}

const NICHT_AUSGEFUEHRT = "Hat die Bank sie nicht ausgeführt, vermerke das zuerst unter „Überweisungen › Erzeugt“.";

/** Ablegen, privat oder bar: Was dann mit der Überweisung ist, weiß niemand mehr; nach „Nicht ausgeführt“ geht es */
export async function pruefeNichtUeberwiesen(tx: Tx, id: string, statt: string, felder?: string[]): Promise<void> {
  const [bezahlt] = await tx.execute(sql`
    select 1 from sepa_transfer_items i where i.document_id = ${id} and not coalesce((
      select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = i.end_to_end_id order by v.created_at desc limit 1), false) limit 1`);
  if (bezahlt) throw new DocumentError(`Zu diesem Beleg gibt es schon eine Überweisung. ${statt} ${NICHT_AUSGEFUEHRT}`, felder && { felder });
}

export async function vorbereitungLoeschen(tx: Tx, id: string): Promise<void> {
  if (await schonErzeugt(tx, [id])) throw new DocumentError("Zu diesem Beleg gibt es schon eine Überweisung. Buche ihn, statt ihn zu löschen.");
  await tx.delete(ueberweisungen).where(and(eq(ueberweisungen.documentId, id), eq(ueberweisungen.status, "vorbereitet")));
}

/** Beim Zusammenlegen fällt der eine Beleg weg; hängt eine Überweisung daran, muss er der sein, der bleibt */
export async function pruefeOhneUeberweisung(tx: Tx, belege: readonly { id: string; filename: string }[]): Promise<void> {
  const u = ueberweisungen;
  for (const { id, filename } of belege) {
    const [vorbereitet] = await tx.select({ id: u.id }).from(u).where(eq(u.documentId, id)).limit(1);
    if (vorbereitet || (await schonErzeugt(tx, [id])))
      throw new DocumentError(`Zu ${filename} gibt es eine Überweisung. Wähle ihn als den Beleg, der bleibt, oder lösche die Überweisung zuerst.`);
  }
}
