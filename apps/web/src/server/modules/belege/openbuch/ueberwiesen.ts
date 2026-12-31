import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { ueberweisungen } from "../../../db/openbuch/zahlungen.ts";
import { ZURUECKGEGEBEN, ZUORDNUNG_GILT } from "../../../db/bank-rueckgabe.ts";
import { alsAndererBelegGebucht } from "../../bank/index.ts";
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

/** Die Abbuchung `x` führt die Überweisung `i` aus: Sie nennt ihre Referenz, oder ohne eine passen Konto, IBAN und Betrag */
const AUSFUEHRUNG = sql`x.bank_account_id = t.bank_account_id and x.amount < 0 and (x.end_to_end_id = i.end_to_end_id or position(i.end_to_end_id in x.purpose) > 0
  or (coalesce(x.end_to_end_id, '') not like 'HABEN-%' and x.purpose not like '%HABEN-%' and x.amount = -i.amount
    and x.booking_date >= t.created_at::date and replace(coalesce(x.counterparty_iban, ''), ' ', '') = i.creditor_iban))`;

/**
 * Ablegen, privat oder bar: Was dann mit der Überweisung ist, weiß niemand mehr. Es geht, wenn das Geld nicht mehr an diesem Beleg
 * hängt: nicht ausgeführt, zurückgekommen, einem anderen Beleg zugeordnet, oder dieselbe Rechnung ist schon als anderer gebucht.
 */
export async function pruefeNichtUeberwiesen(tx: Tx, id: string, statt: string, felder?: string[]): Promise<void> {
  const [bezahlt] = await tx.execute(sql`
    select 1 from sepa_transfer_items i join sepa_transfers t on t.id = i.transfer_id
     where i.document_id = ${id}
       and not coalesce((select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = i.end_to_end_id order by v.created_at desc limit 1), false)
       and not exists (select 1 from bank_transactions x where ${AUSFUEHRUNG} and (${ZURUECKGEGEBEN}
         or exists (select 1 from allocations z where z.transaction_id = x.id and z.document_id is not null and z.document_id <> ${id} and ${ZUORDNUNG_GILT}))) limit 1`);
  if (!bezahlt || (await alsAndererBelegGebucht(id, tx))) return;
  throw new DocumentError(
    `Zu diesem Beleg gibt es schon eine Überweisung. ${statt} Hat die Bank sie nicht ausgeführt, vermerke das zuerst unter „Überweisungen › Erzeugt“. Gehört die Zahlung zu einem anderen Beleg derselben Rechnung, buche ihn und ordne sie ihm zuerst zu.`,
    felder && { felder },
  );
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
