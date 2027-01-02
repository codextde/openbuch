import { formatEuro } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";

/*
 * Vorgänge, deren Beleg fehlt: Die TSE hat sie abgelehnt, oder der Server fiel zwischen Bezahlen und Signieren aus. Das Geld
 * kann dann schon in der Kasse liegen, deshalb steht es sofort in der Übersicht und im Paket für das Finanzamt.
 */

export interface OhneBeleg {
  kasse: string;
  nummer: number;
  tag: string;
  /** Womit der Vorgang endet; null, solange der Kunde noch nicht bezahlt hat */
  ergebnis: "beleg" | "abbruch" | null;
  summe: number;
  /** Was die TSE zuletzt dazu gesagt hat; leer nach einem Absturz */
  grund: string;
}

/** Ein Verkauf, den die Kasse gerade signiert, ist noch keiner davon */
const SIGNIERT_GERADE = 5 * 60_000;

export async function ohneBeleg(jetzt: Date, kasseId?: string): Promise<OhneBeleg[]> {
  const rows = await db.execute<Omit<OhneBeleg, "summe"> & { summe: string }>(sql`
    select k.name as kasse, v.nummer, t.tag::text as tag, z.ergebnis, coalesce(z.summe, 0) as summe, case when s.gelungen then '' else coalesce(s.fehler, '') end as grund
    from openbuch_ladenkasse_vorgaenge v
      join openbuch_ladenkassen k on k.id = v.kasse_id
      join openbuch_ladenkasse_tage t on t.id = v.tag_id
      left join openbuch_ladenkasse_zahlversuche z on z.vorgang_id = v.id
      left join lateral (select * from openbuch_ladenkasse_tse_schritte where vorgang_id = v.id order by created_at desc limit 1) s on true
    where not exists (select 1 from openbuch_ladenkasse_bons b where b.vorgang_id = v.id)
      and (s.abgelehnt or z.beendet_am < ${new Date(jetzt.getTime() - SIGNIERT_GERADE).toISOString()}::timestamptz)
      ${kasseId ? sql`and v.kasse_id = ${kasseId}` : sql``}
    order by t.tag, v.nummer`);
  return rows.map((row) => ({ ...row, summe: Number(row.summe) }));
}

export function ohneBelegText({ nummer, ergebnis, summe, grund }: OhneBeleg): string {
  const was = { beleg: `ist bezahlt (${formatEuro(summe)}) und noch nicht signiert`, abbruch: "ist abgebrochen und noch nicht signiert" };
  return `Beleg ${nummer} ${ergebnis ? was[ergebnis] : "lässt sich nicht signieren, kassiert ist er noch nicht"}${grund ? `: ${grund}` : "."}`;
}
