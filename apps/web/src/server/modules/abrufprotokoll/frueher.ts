import { and, desc, eq, gt, ilike, inArray, lt } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

/**
 * Hatte dieselbe Verbindung den Fehler schon einmal und ging danach wieder? Der letzte Fall vor dem laufenden: Tag des Fehlers
 * und Tag des ersten gelungenen Abrufs danach. `kennzeichen` ist der Code oder das Wort der Bank aus der Meldung.
 */
export async function fehlerSchonGesehen(verbindungId: string, kennzeichen: string): Promise<{ fehlerAm: Date; wiederAm: Date } | null> {
  const l = schema.abrufLaeufe;
  const dieser = eq(l.verbindungId, verbindungId);
  const gelungen = inArray(l.ergebnis, ["ok", "nichts_neu"]);
  const [zuletztGut] = await db.select({ id: l.id }).from(l).where(and(dieser, gelungen)).orderBy(desc(l.id)).limit(1);
  if (!zuletztGut) return null;
  const [fehler] = await db
    .select({ id: l.id, am: l.gestartetAm })
    .from(l)
    .where(and(dieser, eq(l.ergebnis, "fehler"), lt(l.id, zuletztGut.id), ilike(l.meldung, `%${kennzeichen.replace(/[%_\\]/g, "\\$&")}%`)))
    .orderBy(desc(l.id))
    .limit(1);
  if (!fehler) return null;
  const [danach] = await db
    .select({ am: l.gestartetAm })
    .from(l)
    .where(and(dieser, gelungen, gt(l.id, fehler.id)))
    .orderBy(l.id)
    .limit(1);
  return danach ? { fehlerAm: fehler.am, wiederAm: danach.am } : null;
}
