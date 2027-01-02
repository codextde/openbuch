import { and, asc, between, count, desc, eq, inArray, min, sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkasseAusfaelle, ladenkasseAusfallEnden, ladenkasseBons, ladenkasseTse, ladenkasseTseSchritte } from "../../db/openbuch/ladenkasse.ts";

/** Ein Ausfall der TSE mit Zeiten und Gründen, wie ihn der AEAO zu § 146a (Nr. 1.14) dokumentiert haben will */
export interface Ausfall {
  id: string;
  tseId: string;
  tse: string;
  beginn: Date;
  ende: Date | null;
  /** Jeder Grund, den die TSE in dieser Zeit genannt hat, mit dem Zeitpunkt, seit dem es ihn gab */
  gruende: { seit: Date; text: string }[];
  /** Belege, die in dieser Zeit ohne Signatur entstanden */
  belege: number;
}

const a = ladenkasseAusfaelle;
const e = ladenkasseAusfallEnden;
const s = ladenkasseTseSchritte;

/** Aus einem harmlosen Grund kann mitten im Ausfall ein anderer werden, etwa wenn jemand die TSE abschaltet */
async function gruende(ids: readonly string[]): Promise<Map<string, Ausfall["gruende"]>> {
  const je = new Map<string, Ausfall["gruende"]>();
  if (ids.length === 0) return je;
  const seit = min(s.begonnenAm);
  const rows = await db
    .select({ id: a.id, text: s.fehler, seit })
    .from(a)
    .leftJoin(e, eq(e.ausfallId, a.id))
    .innerJoin(s, and(eq(s.tseId, a.tseId), eq(s.gelungen, false), between(s.begonnenAm, a.beginn, sql`coalesce(${e.ende}, 'infinity')`)))
    .where(inArray(a.id, [...ids]))
    .groupBy(a.id, s.fehler)
    .orderBy(asc(seit));
  for (const row of rows) je.set(row.id, [...(je.get(row.id) ?? []), { seit: row.seit!, text: row.text }]);
  return je;
}

/** Ausfälle, der neueste zuerst; mit `nur` die dieser TSE, die in diese Tage hineinreichen */
export async function listeAusfaelle(nur?: { tseIds: readonly string[]; von: string; bis: string }): Promise<Ausfall[]> {
  const rows = await db
    .select({ id: a.id, tseId: a.tseId, tse: ladenkasseTse.name, beginn: a.beginn, ende: e.ende, belege: count(ladenkasseBons.vorgangId) })
    .from(a)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, a.tseId))
    .leftJoin(e, eq(e.ausfallId, a.id))
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.ausfallId, a.id))
    .where(
      nur &&
        and(
          inArray(a.tseId, [...nur.tseIds]),
          sql`(${a.beginn} at time zone 'Europe/Berlin')::date <= ${nur.bis}`,
          sql`(coalesce(${e.ende}, 'infinity') at time zone 'Europe/Berlin')::date >= ${nur.von}`,
        ),
    )
    .groupBy(a.id, ladenkasseTse.name, e.ende)
    .orderBy(desc(a.beginn));
  const je = await gruende(rows.map(({ id }) => id));
  return rows.map((row) => ({ ...row, gruende: je.get(row.id) ?? [] }));
}
