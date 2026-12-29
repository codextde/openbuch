import { type Cents, fehlendeNummern } from "@haben/core";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { tageseinnahmen, tageseinnahmeZeilen } from "../../db/openbuch/kasse.ts";
import { UserError } from "../../errors.ts";

/* Tageseinnahmen lesen; geschrieben werden sie in tageseinnahme.ts */

const t = tageseinnahmen;
const nichtAufgehoben = and(isNull(t.reversesId), sql`not exists (select 1 from openbuch_tageseinnahmen r where r.reverses_id = ${t.id})`);

/** Zu welcher Tageseinnahme Zeilen des Kassenbuchs gehören, samt Anbieter bei Kartenzahlungen */
export async function tageseinnahmeZuZeilen(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, { id: string; anbieter: string }>> {
  if (ids.length === 0) return new Map();
  const z = tageseinnahmeZeilen;
  const rows = await q
    .select({ cashEntryId: z.cashEntryId, id: z.tageseinnahmeId, anbieter: z.anbieter })
    .from(z)
    .where(inArray(z.cashEntryId, [...ids]));
  return new Map(rows.map(({ cashEntryId, ...r }) => [cashEntryId, r]));
}

/** Eine einzelne Zeile herauszunehmen ließe die Kartenzahlungen ohne ihren Umsatz stehen */
export async function assertKeineTageseinnahme(tx: Tx, cashEntryId: string): Promise<void> {
  if ((await tageseinnahmeZuZeilen([cashEntryId], tx)).size > 0) {
    throw new UserError("Diese Zeile gehört zu einer Tageseinnahme. Storniere die ganze Tageseinnahme.");
  }
}

/** Die geltende Tageseinnahme mit dieser Nummer des Z-Bons */
export async function tagMitNummer(q: Db | Tx, kasse: string, zNummer: number): Promise<{ date: string } | undefined> {
  const [row] = await q
    .select({ date: t.date })
    .from(t)
    .where(and(nichtAufgehoben, eq(t.zNummer, zNummer), sql`lower(${t.kasse}) = lower(${kasse})`))
    .limit(1);
  return row;
}

export interface TagesUebersicht {
  /** Je Kasse: letzte Nummer und die Nummern, die davor fehlen */
  kassen: { kasse: string; letzte: number | null; fehlend: number[] }[];
  /** Zuletzt benutzte Anbieter von Kartenzahlungen */
  anbieter: string[];
  /** Z-Bons ohne eine Zeile im Kassenbuch, die neuesten zuerst; dort stornieren ginge also nicht */
  ohneUmsatz: { id: string; datum: string; zNummer: number | null; kasse: string }[];
}

/** Vorgaben für die nächste Tageseinnahme */
export async function tagesUebersicht(q: Db | Tx = db): Promise<TagesUebersicht> {
  const rows = await q.select({ kasse: t.kasse, zNummer: t.zNummer }).from(t).where(nichtAufgehoben).orderBy(desc(t.date), desc(t.createdAt));
  const namen = [...new Set(rows.map((r) => r.kasse))];
  const z = tageseinnahmeZeilen;
  const anbieter = await q.select({ anbieter: z.anbieter }).from(z).where(sql`${z.anbieter} <> ''`).groupBy(z.anbieter).orderBy(asc(z.anbieter));
  const ohneUmsatz = await q
    .select({ id: t.id, datum: t.date, zNummer: t.zNummer, kasse: t.kasse })
    .from(t)
    .where(and(nichtAufgehoben, sql`not exists (select 1 from openbuch_tageseinnahme_zeilen o where o.tageseinnahme_id = ${t.id})`))
    .orderBy(desc(t.createdAt))
    .limit(5);
  return {
    ohneUmsatz,
    kassen: namen.map((kasse) => {
      const nummern = rows.flatMap((r) => (r.kasse === kasse && r.zNummer !== null ? [r.zNummer] : []));
      return { kasse, letzte: nummern.length > 0 ? Math.max(...nummern) : null, fehlend: fehlendeNummern(nummern) };
    }),
    anbieter: anbieter.map((a) => a.anbieter),
  };
}

/** Gezähltes Bargeld der letzten Tageseinnahme gegen den Bestand laut Kassenbuch am Ende ihres Tages */
export async function letzteTagesdifferenz(q: Db | Tx = db): Promise<{ id: string; date: string; differenz: Cents; letzteZeile: number } | null> {
  const [row] = await q
    .select({
      id: t.id,
      date: t.date,
      gezaehlt: t.gezaehlt,
      bestand: t.bestand,
      // Ein Z-Bon ohne Umsatz hat keine eigene Zeile; dann zählt, was es beim Eintragen schon gab
      letzteZeile: sql<number>`coalesce(
        (select max(c.number) from openbuch_tageseinnahme_zeilen z join cash_entries c on c.id = z.cash_entry_id where z.tageseinnahme_id = ${t}.id),
        (select max(c.number) from cash_entries c where c.created_at <= ${t}.created_at))`,
    })
    .from(t)
    .where(nichtAufgehoben)
    .orderBy(desc(t.createdAt))
    .limit(1);
  if (!row || row.gezaehlt === null || row.gezaehlt === row.bestand) return null;
  return { id: row.id, date: row.date, differenz: row.gezaehlt - row.bestand, letzteZeile: Number(row.letzteZeile) };
}

export { nichtAufgehoben as tageseinnahmeGilt };

export const zeilenDerTageseinnahme = (tx: Tx, id: string) =>
  tx
    .select({ id: schema.cashEntries.id, amount: schema.cashEntries.amount })
    .from(tageseinnahmeZeilen)
    .innerJoin(schema.cashEntries, eq(schema.cashEntries.id, tageseinnahmeZeilen.cashEntryId))
    .where(eq(tageseinnahmeZeilen.tageseinnahmeId, id))
    .orderBy(asc(schema.cashEntries.number));
