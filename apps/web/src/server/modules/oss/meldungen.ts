import { asc, eq, isNull, sql } from "drizzle-orm";
import { type Db, db, type Tx } from "../../db/index.ts";
import { ossMeldungen, ossMeldungRuecknahmen } from "../../db/openbuch/oss.ts";

/** Einstellung und Meldungen ändern sich nie gleichzeitig: Beide prüfen, was der andere schreibt */
export async function ossSperre(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('openbuch:oss', 0))`);
}

/** Abgegebene Meldungen ohne die zurückgenommenen, älteste zuerst */
export async function gueltigeMeldungen(q: Db | Tx = db) {
  const m = ossMeldungen;
  return q
    .select({
      id: m.id,
      jahr: m.jahr,
      quartal: m.quartal,
      abgegebenAm: m.abgegebenAm,
      zeilen: m.zeilen,
      berichtigungen: m.berichtigungen,
      zahlbetrag: m.zahlbetrag,
    })
    .from(m)
    .leftJoin(ossMeldungRuecknahmen, eq(ossMeldungRuecknahmen.meldungId, m.id))
    .where(isNull(ossMeldungRuecknahmen.meldungId))
    .orderBy(asc(m.jahr), asc(m.quartal));
}

export type OssMeldung = Awaited<ReturnType<typeof gueltigeMeldungen>>[number];
