import { addDays, type Millis } from "@haben/core";
import { and, asc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { reisen } from "../../db/openbuch/reisen.ts";
import { gilt } from "./person.ts";

/* Fahrten aus dem Fahrtenbuch, die in eine Reise übernommen werden können */

export interface Fahrtenbuchfahrt {
  tripId: string;
  datum: string;
  strecke: string;
  anlass: string;
  km: Millis;
  /** Nur ein privates Fahrzeug bringt Kilometergeld; die Kosten eines betrieblichen stehen schon in den Büchern */
  privat: boolean;
  kennzeichen: string;
  /** Nummer der gebuchten Reise, in der die Fahrt schon steht */
  schonIn: string | null;
}

/** Betriebliche Fahrten, die in den Zeitraum fallen, ohne stornierte */
export async function fahrtenImZeitraum({ von, bis, reiseId }: { von: string; bis: string; reiseId?: string }): Promise<Fahrtenbuchfahrt[]> {
  const t = schema.trips;
  const v = schema.vehicles;
  const rows = await db
    .select({
      ...{ tripId: t.id, datum: t.startDate, ziel: t.destination, umweg: t.detour, anlass: t.purpose, von: t.startKm, bis: t.endKm },
      ...{ zuordnung: v.assignment, kennzeichen: v.licensePlate },
      schonIn: sql<string | null>`(select ${reisen.nummer} from ${reisen}
        where ${reisen.angaben} -> 'fahrten' @> jsonb_build_array(jsonb_build_object('tripId', ${t.id}::text)) and ${gilt()}
          and ${reiseId ? ne(reisen.id, reiseId) : sql`true`} limit 1)`,
    })
    .from(t)
    .innerJoin(v, eq(v.id, t.vehicleId))
    .where(
      and(
        ...[eq(t.kind, "betrieblich"), isNull(t.reversesId), gte(t.startDate, von), lte(t.startDate, bis)],
        sql`not exists (select 1 from trips r where r.reverses_id = ${t.id})`,
      ),
    )
    .orderBy(asc(t.startDate), asc(t.startKm))
    .limit(200);
  return rows.map(({ ziel, umweg, von: start, bis: ende, zuordnung, ...f }) => ({
    ...f,
    strecke: [ziel, umweg && `über ${umweg}`].filter(Boolean).join(", "),
    km: (ende - start) * 1000,
    privat: zuordnung === "privat",
  }));
}

/** Zeitraum, in dem ein Beleg zur Reise gehören kann: Fahrkarten und Hotels werden oft vorher gebucht */
export const belegzeitraum = (beginn: string, ende: string) => ({ von: addDays(beginn, -120), bis: addDays(ende, 60) });
