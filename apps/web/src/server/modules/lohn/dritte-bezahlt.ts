import { type Bestandteil, type Cents, PFAENDUNG_LOHNART, VERSORGUNGSWERK_ABZUG, VORSORGE_LOHNART } from "@haben/core";
import { sql } from "drizzle-orm";
import { REFERENZEN, ZURUECKGEGEBEN } from "../../db/bank-rueckgabe.ts";
import type { Db, Tx } from "../../db/index.ts";

/*
 * Was für eine Person an Dritte geht (Betriebsrente, vermögenswirksame Leistungen, Versorgungswerk, Pfändung) und was davon schon
 * hinausging. Den Gegenstand einer Überweisung bildet `gegenstandDritter`: „dritte:<id>:2026-12“, beim Versorgungswerk mit der Person.
 */

export const gegenstandDritter = (id: string, person: string, year: number, month: number): string =>
  `dritte:${id === VERSORGUNGSWERK_ABZUG ? person : id}:${year}-${String(month).padStart(2, "0")}`;

/** Betrag und Name je Empfänger in einer Abrechnung */
export function anDritteIn(bestandteile: readonly Bestandteil[]): Map<string, { name: string; art: "pfaendung" | "vertrag"; betrag: Cents }> {
  return new Map(
    bestandteile.flatMap((b) =>
      b.dritte
        ? [
            [
              b.dritte.id,
              {
                name: b.lohnart === VORSORGE_LOHNART ? b.bezeichnung.split(":")[0]! : b.bezeichnung,
                art: b.lohnart === PFAENDUNG_LOHNART ? ("pfaendung" as const) : ("vertrag" as const),
                betrag: b.dritte.betrag,
              },
            ] as const,
          ]
        : [],
    ),
  );
}

/**
 * Summe der Überweisungen je Gegenstand, für den das Muster (`like`) gilt; wie beim Lohn (zahlstand.ts) ohne die, die die Bank nicht
 * ausgeführt hat oder deren Geld zurückkam
 */
export async function anDritteBezahlt(q: Db | Tx, muster: readonly string[]): Promise<Map<string, Cents>> {
  if (muster.length === 0) return new Map();
  const zeilen = await q.execute<{ gegenstand: string; betrag: string }>(sql`
    with posten as (
      select gegenstand, amount, end_to_end_id from openbuch_sepa_abgaben
       where gegenstand like any (array[${sql.join(
         muster.map((m) => sql`${m}`),
         sql`, `,
       )}]::text[])),
    umsatz as (
      select r.ref, bool_or(not haben_bank_neutralized(x.id)) as gefunden, bool_or(${ZURUECKGEGEBEN}) as zurueck
        from bank_transactions x cross join lateral ${REFERENZEN} r
       where x.amount < 0 and (x.end_to_end_id like 'HABEN-%' or x.purpose like '%HABEN-%') and r.ref in (select end_to_end_id from posten)
       group by r.ref)
    select p.gegenstand, sum(p.amount) as betrag
      from posten p
      left join umsatz b on b.ref = p.end_to_end_id
      left join lateral (
        select v.nicht_ausgefuehrt from openbuch_ueberweisung_vermerke v where v.end_to_end_id = p.end_to_end_id order by v.created_at desc limit 1) v on true
     where coalesce(b.gefunden, false) or (b.zurueck is not true and v.nicht_ausgefuehrt is not true)
     group by p.gegenstand`);
  return new Map([...zeilen].map((z) => [z.gegenstand, Number(z.betrag)]));
}
