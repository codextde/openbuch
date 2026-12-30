import { formatEuro } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";

/*
 * Bankumsätze unter „Zu klären“: als Zuordnung `zuKlaeren` auf Durchlaufenden Posten (SKR03 1590, SKR04 1370) geparkt,
 * ohne Wirkung auf Gewinn und Umsatzsteuer, bis jemand sie aufhebt und neu zuordnet.
 */

export interface ZuKlaeren {
  /** Zuordnung, die beim Klären aufgehoben wird */
  id: string;
  umsatzId: string;
  datum: string;
  gegenpartei: string;
  zweck: string;
  betrag: number;
  konto: string;
  notiz: string;
  /** Rückfragen zum Umsatz, auch erledigte */
  fragen: number;
}

const offene = (bis?: string): SQL => sql`from allocations a
  join bank_transactions t on t.id = a.transaction_id
  where a.kind = 'zuKlaeren' and a.reverses_id is null
    and not exists (select 1 from allocations r where r.reverses_id = a.id)
    ${bis ? sql`and coalesce(a.date, t.booking_date) <= ${bis}` : sql``}`;

/** Geparkte Umsätze, älteste zuerst */
export async function zuKlaeren(): Promise<ZuKlaeren[]> {
  const rows = await db.execute<{ [K in keyof ZuKlaeren]: string }>(sql`
    select a.id, t.id as "umsatzId", t.booking_date::text as datum, t.counterparty_name as gegenpartei, t.purpose as zweck, a.amount as betrag,
      (select k.name from bank_accounts k where k.id = t.bank_account_id) as konto,
      coalesce((select n.note from allocation_notes n where n.allocation_id = a.id order by n.seq desc limit 1), '') as notiz,
      (select count(*) from openbuch_rueckfragen f where f.transaction_id = t.id) as fragen
    ${offene()} order by t.booking_date, a.created_at`);
  return rows.map((row) => ({ ...row, betrag: Number(row.betrag), fragen: Number(row.fragen) }));
}

/** Anzahl und Summe der Beträge bis zu einem Tag, für Startseite und Hinweise vor einer Meldung */
export async function zuKlaerenStand(bis?: string, q: Db | Tx = db): Promise<{ anzahl: number; summe: number }> {
  const [stand] = await q.execute<{ anzahl: string; summe: string }>(sql`select count(*) as anzahl, coalesce(sum(abs(a.amount)), 0) as summe ${offene(bis)}`);
  return { anzahl: Number(stand?.anzahl ?? 0), summe: Number(stand?.summe ?? 0) };
}

/** Satz für Voranmeldung und Jahreserklärung; null, wenn bis zu dem Tag nichts zu klären ist */
export async function zuKlaerenHinweis(bis: string, folge: string, q: Db | Tx = db): Promise<string | null> {
  const stand = await zuKlaerenStand(bis, q);
  return stand.anzahl === 0 ? null : satz(stand, folge);
}

function satz({ anzahl, summe }: { anzahl: number; summe: number }, folge: string): string {
  return `${anzahl === 1 ? "Ein Umsatz" : `${anzahl} Umsätze`} über ${formatEuro(summe)} ${anzahl === 1 ? "steht" : "stehen"} noch unter „Zu klären“. ${folge}`;
}

/**
 * Vor dem Jahresabschluss zählt der Tag der Zahlung, nicht der Tag, an dem sie geparkt wurde: Aufheben lässt sich die
 * Zuordnung nur, solange das Jahr der Zahlung offen ist (allocation-reversal.ts). Eine Zahlung aus dem Dezember, im Januar
 * geparkt, hält also ihr Jahr offen. Ist es schon abgeschlossen, bleibt es bei einem Hinweis, sonst ginge kein Abschluss mehr.
 */
export async function zuKlaerenVorAbschluss(bis: string, q: Db | Tx = db): Promise<{ tone: "fehler" | "hinweis"; text: string }[]> {
  const rows = await q.execute<{ zu: boolean; anzahl: string; summe: string }>(sql`
    select exists (select 1 from year_closings c where c.year = haben_wirtschaftsjahr(t.booking_date)) as zu, count(*) as anzahl, sum(abs(a.amount)) as summe
    ${offene()} and t.booking_date <= ${bis} group by 1 order by 1`);
  return rows.map(({ zu, anzahl, summe }) => ({
    tone: zu ? "hinweis" : "fehler",
    text: satz(
      { anzahl: Number(anzahl), summe: Number(summe) },
      zu
        ? "Die Zahlung liegt in einem abgeschlossenen Jahr, die Zuordnung lässt sich deshalb nicht mehr aufheben. Buche den Betrag im offenen Jahr von den Durchlaufenden Posten auf das richtige Konto um."
        : "Ordne sie vorher zu, nach dem Abschluss geht das nicht mehr.",
    ),
  }));
}
