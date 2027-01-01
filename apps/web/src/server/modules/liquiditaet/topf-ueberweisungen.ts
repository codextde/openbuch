import type { Cents } from "@haben/core";
import { sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";

/*
 * Überweisungen aus Töpfen aufs eigene Rücklagekonto (zahlungen/topf.ts). Ausgeführt ist eine, wenn der Kontoauszug ihre
 * Referenz zeigt oder jemand sie als ausgeführt vermerkt hat; erst dann ist das Geld aus dem Topf.
 */

export interface TopfUeberweisung {
  topfId: string;
  ueberweisungId: string;
  konto: string;
  betrag: Cents;
  /** vorbereitet: steht unter Überweisungen; unterwegs: in einer Datei oder einem Auftrag */
  stand: "vorbereitet" | "unterwegs" | "ausgefuehrt";
  datum: string | null;
}

export async function topfUeberweisungen(q: Db | Tx = db): Promise<TopfUeberweisung[]> {
  const rows = await q.execute<{ topf_id: string; id: string; konto: string; betrag: string; status: string; tag: string | null; vermerkt: string | null }>(sql`
    select l.topf_id, u.id, a.name as konto, coalesce(p.betrag, u.betrag) as betrag, u.status, x.tag,
           case when v.ausgefuehrt then (v.created_at at time zone 'Europe/Berlin')::date::text end as vermerkt
      from openbuch_topf_ueberweisungen l
      join openbuch_ueberweisungen u on u.id = l.ueberweisung_id
      join bank_accounts a on a.id = u.nach_konto_id
      left join openbuch_ueberweisung_posten p on p.ueberweisung_id = u.id
      left join sepa_transfers t on t.id = p.transfer_id
      left join lateral (
        select b.booking_date::text as tag from bank_transactions b
         where b.bank_account_id = t.bank_account_id and b.booking_date >= t.created_at::date - 1 and b.amount < 0
           and (b.end_to_end_id = p.end_to_end_id or position(p.end_to_end_id in b.purpose) > 0) and not haben_bank_neutralized(b.id)
         order by b.booking_date limit 1) x on true
      left join lateral (
        select w.nicht_ausgefuehrt, w.ausgefuehrt, w.created_at from openbuch_ueberweisung_vermerke w
         where w.end_to_end_id = p.end_to_end_id order by w.created_at desc limit 1) v on true
     where x.tag is not null or not coalesce(v.nicht_ausgefuehrt, false)
     order by l.created_at`);
  return rows.map((r) => {
    const datum = r.tag ?? r.vermerkt;
    const offen = r.status === "vorbereitet" ? "vorbereitet" : "unterwegs";
    return { topfId: r.topf_id, ueberweisungId: r.id, konto: r.konto, betrag: Number(r.betrag), stand: datum ? "ausgefuehrt" : offen, datum };
  });
}
