import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";

/*
 * Was die Aufzeichnungen der TSE über die von OpenBuch verraten. Beides folgt aus den gespeicherten Aufrufen und bleibt
 * deshalb stehen: Löschen lassen sie sich nicht.
 */

/** Eine Lücke in den Vorgangsnummern der TSE, zwischen zwei Vorgängen, die OpenBuch kennt */
export interface Nummernluecke {
  von: number;
  bis: number;
  anzahl: number;
  davor: Date;
  danach: Date;
}

/**
 * Die TSE zählt jeden Vorgang. Fehlen in OpenBuch Nummern, hat ein anderes Programm sie benutzt, oder eine ältere Sicherung
 * wurde eingespielt. Ein Aufruf ohne Antwort kann eine Nummer verbraucht haben; so viele gelten als erklärt
 */
export async function unbekannteVorgaenge(tseId: string): Promise<Nummernluecke[]> {
  const rows = await db.execute<{ vorher: string; nummer: string; davor: string; danach: string; ohne_antwort: string }>(sql`
    with bekannt as (
      select transaktion, min(zeit) as zeit from openbuch_ladenkasse_tse_schritte where tse_id = ${tseId} and transaktion is not null group by transaktion
      union all
      select transaktion, coalesce(zeit, zeitpunkt) from openbuch_ladenkasse_tse_pruefungen where tse_id = ${tseId} and transaktion is not null
    ), folge as (
      select lag(transaktion) over w as vorher, transaktion as nummer, lag(zeit) over w as davor, zeit as danach from bekannt window w as (order by transaktion)
    )
    select f.*, (
      select count(*) from openbuch_ladenkasse_tse_schritte s
      where s.tse_id = ${tseId} and s.schritt = 'start' and not s.gelungen and not s.abgelehnt and s.beendet_am >= f.davor and s.begonnen_am <= f.danach + interval '5 minutes'
    ) + (
      select count(*) from openbuch_ladenkasse_tse_pruefungen p
      where p.tse_id = ${tseId} and p.transaktion is null and p.zeitpunkt between f.davor and f.danach + interval '5 minutes'
    ) as ohne_antwort
    from folge f where f.nummer - f.vorher > 1 order by f.nummer`);
  return rows
    .map((r) => ({
      von: Number(r.vorher) + 1,
      bis: Number(r.nummer) - 1,
      anzahl: Number(r.nummer) - Number(r.vorher) - 1 - Number(r.ohne_antwort),
      davor: new Date(r.davor),
      danach: new Date(r.danach),
    }))
    .filter(({ anzahl }) => anzahl > 0);
}

/** Transaktionen, die jemand mit dem Zugang zur TSE beendet hat, ehe OpenBuch es tat; signiert hat den Beleg eine neue */
export const vonAussenBeendet = (kasseId: string, { von, bis }: { von: string; bis: string }) =>
  db.execute<{ nummer: number; tag: string; transaktion: string | null; grund: string }>(sql`
    select v.nummer, t.tag::text as tag, s.fehler as grund,
      (select b.transaktion from openbuch_ladenkasse_tse_schritte b where b.kennung = s.kennung and b.schritt = 'start' and b.gelungen) as transaktion
    from openbuch_ladenkasse_tse_schritte s
      join openbuch_ladenkasse_vorgaenge v on v.id = s.vorgang_id
      join openbuch_ladenkasse_tage t on t.id = v.tag_id
    where s.verbraucht and s.abgelehnt and v.kasse_id = ${kasseId} and t.tag between ${von} and ${bis}
    order by s.created_at`);

/** Belege, bei denen die Uhr der TSE mehr als fünf Minuten neben der des Servers lag */
export interface Uhrenabweichung {
  belege: number;
  minuten: number;
  erster: Date;
  letzter: Date;
}

export async function uhrenabweichung(tseId: string, tage?: { kasseId: string; von: string; bis: string }): Promise<Uhrenabweichung | null> {
  const nur = tage ? sql`and v.kasse_id = ${tage.kasseId} and t.tag between ${tage.von} and ${tage.bis}` : sql``;
  // Die Bedingung an die Zeiten steht so auch im Index openbuch_ladenkasse_tse_schritte_uhr
  const [row] = await db.execute<{ belege: string; sekunden: string; erster: string; letzter: string }>(sql`
    select count(distinct s.vorgang_id) as belege, max(abs(extract(epoch from s.beendet_am - s.zeit))) as sekunden, min(s.beendet_am) as erster, max(s.beendet_am) as letzter
    from openbuch_ladenkasse_tse_schritte s
      join openbuch_ladenkasse_vorgaenge v on v.id = s.vorgang_id
      join openbuch_ladenkasse_tage t on t.id = v.tag_id
    where s.tse_id = ${tseId} and abs(extract(epoch from s.beendet_am - s.zeit)) > 300 ${nur}`);
  if (!row || Number(row.belege) === 0) return null;
  return { belege: Number(row.belege), minuten: Math.round(Number(row.sekunden) / 60), erster: new Date(row.erster), letzter: new Date(row.letzter) };
}
