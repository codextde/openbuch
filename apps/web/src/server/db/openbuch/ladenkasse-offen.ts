import type { Cents } from "@haben/core";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../index.ts";

/*
 * Was echte Ladenkassen aufgezeichnet haben und was noch nicht in den Büchern steht. Die Ladenkasse bucht es nach, und der
 * Jahresabschluss wartet darauf: Ist das Jahr erst abgeschlossen, geht es nicht mehr.
 */

export interface LadenkasseOffen {
  /** tag: nicht abgeschlossen; abschluss und rechnung bucht die Kasse selbst; differenz braucht jemanden, der Ursache und Steuer nennt */
  art: "tag" | "abschluss" | "rechnung" | "differenz";
  id: string;
  kasse: string;
  seriennummer: string;
  tag: string;
  /** Nummer des Abschlusses oder des Belegs */
  nummer: number;
  betrag: Cents;
  notiz: string;
}

export async function ladenkasseOffen(q: Db | Tx, zeitraum?: { von: string; bis: string }): Promise<LadenkasseOffen[]> {
  const rows = await q.execute<Omit<LadenkasseOffen, "betrag"> & { betrag: string }>(sql`
    with echte as (
      select k.id, k.name, k.seriennummer from openbuch_ladenkassen k join openbuch_ladenkasse_tse s on s.id = k.tse_id where s.umgebung = 'echt'
    ), belege as (
      select v.id, k.name as kasse, k.seriennummer, t.tag, v.nummer, v.art, v.storniert_id, v.notiz, b.summe, (b.beendet_am at time zone 'Europe/Berlin')::date as am,
        exists (select 1 from openbuch_ladenkasse_abschluesse a where a.tag_id = t.id) as abgeschlossen
      from openbuch_ladenkasse_vorgaenge v
        join echte k on k.id = v.kasse_id
        join openbuch_ladenkasse_tage t on t.id = v.tag_id
        join openbuch_ladenkasse_bons b on b.vorgang_id = v.id and b.ergebnis = 'beleg'
      where v.art in ('rechnung', 'storno', 'differenz')
    ), offen as (
      select 'tag' as art, t.id, k.name as kasse, k.seriennummer, t.tag, t.z_nummer as nummer, 0 as betrag, '' as notiz
      from openbuch_ladenkasse_tage t join echte k on k.id = t.kasse_id
      where not exists (select 1 from openbuch_ladenkasse_abschluesse a where a.tag_id = t.id)
      union all
      select 'abschluss', t.id, k.name, k.seriennummer, t.tag, t.z_nummer, 0, ''
      from openbuch_ladenkasse_tage t join echte k on k.id = t.kasse_id join openbuch_ladenkasse_abschluesse a on a.tag_id = t.id
      where not exists (
        select 1 from openbuch_ladenkasse_buchungen u join openbuch_tageseinnahmen e on e.id = u.tageseinnahme_id
        where u.tag_id = t.id and not exists (select 1 from openbuch_tageseinnahmen r where r.reverses_id = e.id))
      union all
      -- Eine Zahlung ohne Buchung, oder ein Storno, dessen Zahlung im Kassenbuch noch gilt
      select 'rechnung', v.id, v.kasse, v.seriennummer, v.am, v.nummer, v.summe, v.notiz from belege v
      where not exists (select 1 from openbuch_ladenkasse_buchungen u where u.vorgang_id = v.id)
        and ((v.art = 'rechnung' and not exists (select 1 from openbuch_ladenkasse_vorgaenge s where s.storniert_id = v.id))
          or (v.art = 'storno' and exists (select 1 from openbuch_ladenkasse_buchungen u where u.vorgang_id = v.storniert_id
            and not exists (select 1 from cash_entries r where r.reverses_id = u.cash_entry_id))))
      union all
      -- Storniert jemand die Buchung, ist die Differenz wieder offen
      select 'differenz', v.id, v.kasse, v.seriennummer, v.tag, v.nummer, v.summe, v.notiz from belege v
      where v.art = 'differenz' and v.abgeschlossen and not exists (
        select 1 from openbuch_ladenkasse_buchungen u where u.vorgang_id = v.id
          and not exists (select 1 from cash_entries r where r.reverses_id = u.cash_entry_id))
    )
    select art, id, kasse, seriennummer, tag::text as tag, nummer, betrag, notiz from offen
    ${zeitraum ? sql`where tag between ${zeitraum.von} and ${zeitraum.bis}` : sql``}
    order by tag, nummer, art`);
  return rows.map((row) => ({ ...row, betrag: Number(row.betrag) }));
}
