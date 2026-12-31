import { inArray } from "drizzle-orm";
import type { Db, Tx } from "../../../db/index.ts";
import { kapestVermerke } from "../../../db/openbuch/kapest-vermerk.ts";

/** Ausschüttungen, deren Anmeldung als außerhalb abgegeben vermerkt ist */
export async function vermerkte(ids: string[], q: Db | Tx): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await q.select({ id: kapestVermerke.dividendId }).from(kapestVermerke).where(inArray(kapestVermerke.dividendId, ids));
  return rows.map((r) => r.id);
}
