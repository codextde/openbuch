import type { Cents, PostenTeil } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";

/*
 * Bestand der sonstigen Posten (packages/core/src/openbuch/posten.ts): die Summe ihrer Bewegungen. Betrag und Tag trägt die Zeile, auf die
 * eine Bewegung zeigt; ihre Gegenzeile zählt über den Verweis mit, sobald jemand die Zuordnung, Kassenzeile oder Zahlung aufhebt.
 */

export type Bewegungsquelle = "bank" | "kasse" | "beleg" | "buchung" | "rechnung" | "uebernahme";

export interface Postenbewegung {
  /** Die Bewegung selbst; bei einer Gegenzeile die, die sie aufhebt */
  id: string;
  postenId: string;
  teil: PostenTeil;
  quelle: Bewegungsquelle;
  datum: string;
  betrag: Cents;
  text: string;
  /** Hebt eine frühere Bewegung auf */
  gegen: boolean;
  /** Bankumsatz, Kassenzeile, Beleg, Rechnung oder Buchung, je nach Quelle; null bei dem, was schon vor OpenBuch offen war */
  verweis: string | null;
}

const bewegungenSql = sql`(
  select b.id, b.posten_id, b.teil, 'bank' as quelle, coalesce(a.date, t.booking_date) as datum, a.amount as betrag, t.counterparty_name as text,
         a.reverses_id is not null as gegen, t.id as verweis, a.created_at as am
    from openbuch_posten_bewegungen b join allocations a on coalesce(a.reverses_id, a.id) = b.allocation_id join bank_transactions t on t.id = a.transaction_id
  union all
  select b.id, b.posten_id, b.teil, 'kasse', c.date, c.amount, 'Kassenbuch Nr. ' || c.number, c.reverses_id is not null, c.id, c.created_at
    from openbuch_posten_bewegungen b join cash_entries c on coalesce(c.reverses_id, c.id) = b.cash_entry_id
  union all
  select b.id, b.posten_id, b.teil, 'beleg', z.date, -z.amount, coalesce(nullif(concat_ws(' ', d.supplier_name, d.invoice_number), ''), d.filename),
         z.reverses_id is not null, z.document_id, z.created_at
    from openbuch_posten_bewegungen b join openbuch_belegzahlungen z on coalesce(z.reverses_id, z.id) = b.belegzahlung_id join documents d on d.id = z.document_id
  union all
  select b.id, b.posten_id, b.teil, case when b.journal_entry_id is null then 'uebernahme' else 'buchung' end, b.datum, b.betrag, b.text,
         b.reverses_id is not null, b.journal_entry_id, b.created_at
    from openbuch_posten_bewegungen b where b.betrag is not null and b.invoice_id is null
  union all
  select b.id, b.posten_id, b.teil, 'rechnung', b.datum, b.betrag, b.text, false, b.invoice_id, b.created_at
    from openbuch_posten_bewegungen b where b.invoice_id is not null
  union all
  select b.id, b.posten_id, b.teil, 'rechnung', s.issue_date, -b.betrag, s.number || ' (Storno)', true, s.id, b.created_at
    from openbuch_posten_bewegungen b join invoices s on s.corrects_id = b.invoice_id and s.kind = 'storno' and s.status = 'final')`;

/** Bewegungen in ihrer Reihenfolge; ein Darlehen hat dazu Zinsen, die seinen Bestand nicht ändern (`teil`) */
export async function postenBewegungenVon(postenId: string, q: Db | Tx = db): Promise<Postenbewegung[]> {
  const rows = await q.execute<Record<string, string | boolean>>(sql`select * from ${bewegungenSql} m where m.posten_id = ${postenId} order by m.datum, m.am`);
  return rows.map((r) => ({
    id: String(r.id),
    postenId: String(r.posten_id),
    teil: r.teil as PostenTeil,
    quelle: r.quelle as Bewegungsquelle,
    datum: String(r.datum),
    betrag: Number(r.betrag),
    text: String(r.text),
    gegen: r.gegen === true,
    verweis: r.verweis === null ? null : String(r.verweis),
  }));
}

export interface Postenstand {
  /** Positiv: der Betrieb schuldet; negativ: er bekommt */
  bestand: Cents;
  /** Was über Bank und Kasse schon abging, abzüglich dessen, was zurückkam */
  ausgezahlt: Cents;
  /** Gezahlte (−) und erhaltene (+) Zinsen */
  zinsen: Cents;
  bewegungen: number;
  letzte: string | null;
}

export const LEERER_STAND: Postenstand = { bestand: 0, ausgezahlt: 0, zinsen: 0, bewegungen: 0, letzte: null };

/** Bestand je Posten, mit `bis` bis zu diesem Tag; ohne Bewegung fehlt der Posten */
export async function postenBestaende(q: Db | Tx = db, { bis, nur }: { bis?: string; nur?: SQL } = {}): Promise<Map<string, Postenstand>> {
  const rows = await q.execute<Record<string, string>>(sql`
    select m.posten_id, sum(m.betrag) filter (where m.teil = 'kapital') as bestand, sum(m.betrag) filter (where m.teil = 'zins') as zinsen,
           -sum(m.betrag) filter (where m.teil = 'kapital' and m.quelle in ('bank', 'kasse')) as ausgezahlt,
           count(*) as bewegungen, max(m.datum)::text as letzte
      from ${bewegungenSql} m where ${bis ? sql`m.datum <= ${bis}` : sql`true`} and ${nur ?? sql`true`} group by m.posten_id`);
  return new Map(
    rows.map((r) => [
      r.posten_id!,
      {
        ...{ bestand: Number(r.bestand ?? 0), ausgezahlt: Number(r.ausgezahlt ?? 0), zinsen: Number(r.zinsen ?? 0) },
        ...{ bewegungen: Number(r.bewegungen), letzte: r.letzte ?? null },
      },
    ]),
  );
}

export async function postenBestand(postenId: string, q: Db | Tx = db): Promise<Postenstand> {
  return (await postenBestaende(q, { nur: sql`m.posten_id = ${postenId}` })).get(postenId) ?? LEERER_STAND;
}
