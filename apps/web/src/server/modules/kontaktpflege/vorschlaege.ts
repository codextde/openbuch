import { addDays } from "@haben/core";
import { sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { verworfeneVorschlaege } from "../../db/openbuch/kontaktpflege.ts";
import { quoteReminderProblemOf } from "../rechnungen/index.ts";

/** So lange darf ein Kunde über ein Angebot nachdenken, bevor OpenBuch zum Nachfassen rät */
const NACHFASSEN_NACH_TAGEN = 7;
/** Ein Vorschlag je Angebot; mehr als so viele auf einmal helfen niemandem */
const VORSCHLAEGE_MAX = 10;

export interface Vorschlag {
  quoteId: string;
  number: string;
  contactId: string | null;
  kunde: string;
  issueDate: string;
}

/**
 * „Angebot nachfassen“: offene Angebote ohne Antwort seit einer Woche, zu denen es noch keine Aufgabe und keine Mail zum
 * Nachfassen gibt und die niemand abgewählt hat, das älteste zuerst. Ob Nachfassen noch geht, sagt dieselbe Regel wie am Angebot.
 */
export async function nachfassVorschlaege(heute: string, contactId: string | null = null): Promise<Vorschlag[]> {
  const zeilen = await db.execute<{ id: string; number: string; contact_id: string | null; kunde: string | null; issue_date: string }>(sql`
    select q.id, q.number, haben_openbuch_kontakt(q.id, q.contact_id) as contact_id, q.buyer ->> 'name' as kunde, q.issue_date::text as issue_date
    from quotes q where q.status = 'final' and q.decision is null and q.issue_date <= ${addDays(heute, -NACHFASSEN_NACH_TAGEN)}::date and q.valid_until >= ${heute}::date
      and not exists (select 1 from openbuch_aufgaben_verworfen v where v.id = q.id)
      and not exists (select 1 from openbuch_aufgaben a where a.quote_id = q.id)
      and not exists (select 1 from mail_log m where m.quote_id = q.id and m.kind = 'nachfassen' and m.ok)
      ${contactId ? sql`and haben_openbuch_kontakt(q.id, q.contact_id) = ${contactId}` : sql``}
    order by q.issue_date, q.number limit 50`);
  const offen: Vorschlag[] = [];
  for (const { id, number, contact_id, kunde, issue_date } of zeilen) {
    if (offen.length === VORSCHLAEGE_MAX) break;
    if ((await quoteReminderProblemOf(id, heute)) === null)
      offen.push({ quoteId: id, number, contactId: contact_id, kunde: kunde ?? "", issueDate: issue_date });
  }
  return offen;
}

export async function verwerfeVorschlag(actor: string, quoteId: string): Promise<void> {
  await withActor(actor, (tx) => tx.insert(verworfeneVorschlaege).values({ id: quoteId }).onConflictDoNothing());
}
