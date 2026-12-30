import { sortTags, type TagRef } from "@haben/core";
import { sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import { OBJEKT_SPALTE, OBJEKT_TABELLE, type TagObjekt } from "./objekt-spalten.ts";
import { ensureTags } from "./tags.ts";

const tabelle = sql.identifier(OBJEKT_TABELLE);

/** Das Objekt trägt danach genau die Tags zu `names`; fehlende entstehen dabei. Was bleibt, wird nicht gelöst und neu angelegt */
export async function setzeObjektTags(tx: Tx, art: TagObjekt, id: string, names: readonly string[]): Promise<void> {
  const spalte = sql.identifier(OBJEKT_SPALTE[art]);
  const ids = (await ensureTags(tx, names)).map((tag) => tag.id);
  await tx.execute(sql`delete from ${tabelle} where ${spalte} = ${id} and tag_id <> all(${sql.param(ids)}::uuid[])`);
  if (ids.length > 0)
    await tx.execute(sql`insert into ${tabelle} (${spalte}, tag_id) select ${id}::uuid, tag from unnest(${sql.param(ids)}::uuid[]) tag on conflict do nothing`);
}

/** Tags je Objekt von A bis Z; ein Objekt ohne Tags fehlt in der Map */
export async function tagsVonObjekten(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, TagRef[]>> {
  if (ids.length === 0) return new Map();
  const spalten = sql.join(
    Object.values(OBJEKT_SPALTE).map((spalte) => sql`l.${sql.identifier(spalte)}`),
    sql`, `,
  );
  const rows = await q.execute<{ objekt: string; id: string; name: string }>(sql`
    select coalesce(${spalten}) as objekt, t.id, t.name from ${tabelle} l join tags t on t.id = l.tag_id
    where coalesce(${spalten}) = any(${sql.param([...new Set(ids)])}::uuid[])`);
  const je = new Map<string, TagRef[]>();
  for (const { objekt, id, name } of rows) je.set(objekt, [...(je.get(objekt) ?? []), { id, name }]);
  return new Map([...je].map(([objekt, tags]) => [objekt, sortTags(tags)]));
}
