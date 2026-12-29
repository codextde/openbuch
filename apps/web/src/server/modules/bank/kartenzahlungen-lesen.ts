import { addDays, type Cents, type OffeneKartenzahlung } from "@haben/core";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { kartenauszahlungen, tageseinnahmeZeilen } from "../../db/openbuch/kasse.ts";

/* Kartenzahlungen aus Tageseinnahmen, die der Anbieter noch nicht ausgezahlt hat */

/** Eine aufgehobene Zuordnung zählt nicht: Ihre Kartenzahlungen sind wieder offen */
const ausgezahlt = sql`exists (
  select 1 from ${kartenauszahlungen} k where k.cash_entry_id = ${schema.cashEntries.id}
    and not exists (select 1 from allocations r where r.reverses_id = k.allocation_id))`;

export async function ausgezahlteKarten(q: Db | Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const c = schema.cashEntries;
  const rows = await q
    .select({ id: c.id })
    .from(c)
    .where(and(inArray(c.id, [...ids]), ausgezahlt));
  return new Set(rows.map((r) => r.id));
}

export async function offeneKartenzahlungen(q: Db | Tx = db): Promise<OffeneKartenzahlung[]> {
  const c = schema.cashEntries;
  const rows = await q
    .select({ id: c.id, anbieter: tageseinnahmeZeilen.anbieter, datum: c.date, betrag: c.amount })
    .from(c)
    .innerJoin(tageseinnahmeZeilen, eq(tageseinnahmeZeilen.cashEntryId, c.id))
    .where(and(eq(c.kind, "karte"), isNull(c.reversesId), sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`, sql`not ${ausgezahlt}`))
    .orderBy(asc(c.date), asc(c.number));
  return rows.map((r) => ({ ...r, betrag: -r.betrag }));
}

/** So lange ist eine Auszahlung üblicherweise unterwegs; danach meldet die Übersicht das Geld im Geldtransit */
const UNTERWEGS_TAGE = 14;

/** Kartenzahlungen, deren Auszahlung noch kommen kann: Sie stehen zu Recht im Geldtransit */
export async function kartenUnterwegs(heute: string): Promise<Cents> {
  return (await offeneKartenzahlungen()).filter((k) => k.datum >= addDays(heute, -UNTERWEGS_TAGE)).reduce((s, k) => s + k.betrag, 0);
}
