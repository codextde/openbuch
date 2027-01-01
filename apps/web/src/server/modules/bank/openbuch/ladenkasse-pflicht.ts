import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../../db/index.ts";
import { ladenkassen, ladenkasseTse } from "../../../db/openbuch/ladenkasse.ts";
import { CashError } from "../cash.ts";

/*
 * Mit einer Ladenkasse in Betrieb zeichnet ihre TSE jedes Bargeld von Kunden auf (§ 146a AO). Das Kassenbuch nimmt es dann
 * nicht mehr von Hand; dasselbe prüft die Datenbank (haben_openbuch_ladenkasse_pflicht). Eine Testkasse ändert nichts.
 */

/** Name einer echten Ladenkasse, die an diesem Tag in Betrieb ist; null ohne eine */
export async function ladenkasseInBetrieb(datum: string, q: Db | Tx = db): Promise<string | null> {
  const k = ladenkassen;
  const [row] = await q
    .select({ name: k.name })
    .from(k)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, k.tseId))
    .where(and(eq(ladenkasseTse.umgebung, "echt"), lte(k.inBetriebAm, datum), or(isNull(k.ausserBetriebAm), gte(k.ausserBetriebAm, datum))))
    .orderBy(asc(k.createdAt))
    .limit(1);
  return row?.name ?? null;
}

export async function pruefeLadenkasse(tx: Tx, datum: string): Promise<void> {
  const name = await ladenkasseInBetrieb(datum, tx);
  if (name === null) return;
  throw new CashError(
    `Bargeld von Kunden kassierst du über die Ladenkasse „${name}“, damit die TSE es aufzeichnet. Eine Rechnung findest du dort unter „Rechnung kassieren“. Die Summe einer anderen Kasse trägst du als Tageseinnahme ein.`,
  );
}

/** Die Tage einer Ladenkasse kommen nur aus ihrem Abschluss, nie von Hand oder aus einer Datei */
export async function pruefeKeineLadenkasse(tx: Tx, name: string): Promise<void> {
  const [row] = await tx
    .select({ name: ladenkassen.name })
    .from(ladenkassen)
    .where(sql`lower(${ladenkassen.name}) = lower(${name})`);
  if (row) throw new CashError(`„${row.name}“ ist deine Ladenkasse in OpenBuch. Ihre Tage bucht sie mit dem Abschluss selbst.`);
}
