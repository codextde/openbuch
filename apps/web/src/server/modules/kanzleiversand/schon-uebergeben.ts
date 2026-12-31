import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";

/**
 * Belege, deren Dateien schon unter einer anderen Nummer bei der Kanzlei liegen, als „Beleg Adresse“: nach Storno und neuer
 * Erfassung (`replaces_document_id`, auch über mehrere Schritte), oder wenn dieselbe Datei an einer Kassenzeile oder Bankbuchung
 * hing. Dauerbelege tragen dagegen jeden Monat mit Absicht dieselbe Datei; sie verbindet kein Storno, also gehen sie hinaus.
 */
export async function schonUebergeben(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const zeilen = await db.execute<{ id: string; adresse: string }>(sql`
    with recursive neu as (select unnest(${sql.param(ids)}::uuid[]) as id),
    vorgaenger (id, alt) as (
      select d.id, d.replaces_document_id from documents d join neu on neu.id = d.id where d.replaces_document_id is not null
      union
      select v.id, d.replaces_document_id from vorgaenger v join documents d on d.id = v.alt where d.replaces_document_id is not null
    ),
    dateien (art, quelle, sha256) as (
      select 'beleg', id, sha256 from documents
      union select 'beleg', document_id, sha256 from openbuch_beleg_dateien
      union select 'direktbuchung', allocation_id, sha256 from allocation_files
      union select 'kasse', cash_entry_id, sha256 from cash_entry_files
    )
    select n.quelle as id, s.adresse
    from neu
    join dateien n on n.quelle = neu.id
    join dateien a on a.sha256 = n.sha256 and a.quelle <> n.quelle
    join openbuch_kanzleisendungen s on s.quelle_id = a.quelle and s.status in ('gesendet', 'laeuft', 'ungewiss')
    where n.art <> 'beleg' or a.art <> 'beleg' or exists (select 1 from vorgaenger v where v.id = n.quelle and v.alt = a.quelle)
    group by n.quelle, a.quelle, s.adresse
    having count(*) = (select count(*) from dateien d where d.quelle = n.quelle)`);
  return new Set([...zeilen].map(({ id, adresse }) => `${id} ${adresse}`));
}
