import { and, asc, desc, eq, gte, isNotNull, lte, min, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkassen, ladenkasseSicherungen, ladenkasseTse, ladenkasseTseSchritte } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { storeFile } from "../../../storage.ts";
import { today } from "../../../today.ts";
import { offenerVorgang } from "../ablauf/lesen.ts";
import { inReihe } from "../ablauf/reihe.ts";
import { LadenkasseError } from "../fehler.ts";
import type { TseExport } from "../tse/schnittstelle.ts";
import { type TseRow, verbindungZu } from "../tse/verbinden.ts";

/*
 * Aufzeichnungen der TSE im eigenen Archiv. fiskaly hebt sie nur drei Monate auf, das Finanzamt fragt zehn Jahre danach.
 * Jede Sicherung macht dort weiter, wo die vorige aufgehört hat; zusammen sind sie lückenlos.
 */

export type SicherungRow = typeof ladenkasseSicherungen.$inferSelect;

const s = ladenkasseSicherungen;

export async function letzteSicherung(tseId: string): Promise<SicherungRow | undefined> {
  const [row] = await db.select().from(s).where(eq(s.tseId, tseId)).orderBy(desc(s.bis)).limit(1);
  return row;
}

/** Legt einen Export der TSE ab. Die Datei bleibt, wie der Hersteller sie liefert */
export async function legeExportAb(actor: string, tse: TseRow, { tar, von, bis }: TseExport): Promise<void> {
  await withActor(actor, async (tx) => {
    const sha256 = await storeFile(tar, tx);
    const filename = `tse-${tse.seriennummer!.slice(0, 12)}-${String(von).padStart(9, "0")}-${String(bis).padStart(9, "0")}.tar`;
    await tx.insert(s).values({ tseId: tse.id, filename, sha256, size: tar.length, von, bis, createdBy: actor }).onConflictDoNothing();
  });
}

/** Holt, was seit der letzten Sicherung dazukam. Ohne Neues passiert nichts */
export async function sichereTse(actor: string, tseId: string): Promise<boolean> {
  return inReihe(`tse:${tseId}`, async () => {
    const [tse] = await db.select().from(ladenkasseTse).where(eq(ladenkasseTse.id, tseId));
    if (!tse?.seriennummer) throw new LadenkasseError("Diese TSE ist nicht eingerichtet.");
    const ergebnis = await verbindungZu(tse).exportiere(((await letzteSicherung(tseId))?.bis ?? 0) + 1);
    if (!ergebnis) return false;
    await legeExportAb(actor, tse, ergebnis);
    return true;
  });
}

/** TSE mit Aufzeichnungen, die noch nicht im Archiv liegen, und wie alt die älteste davon ist. Nur solche, die sich ohne PIN auslesen lassen */
export async function ungesichert(): Promise<{ id: string; name: string; seit: Date }[]> {
  const t = ladenkasseTseSchritte;
  const rows = await db
    .select({ id: ladenkasseTse.id, name: ladenkasseTse.name, seit: min(t.beendetAm) })
    .from(ladenkasseTse)
    .innerJoin(t, and(eq(t.tseId, ladenkasseTse.id), eq(t.gelungen, true), isNotNull(t.zaehler)))
    .where(and(eq(ladenkasseTse.art, "fiskaly"), sql`${t.zaehler} > (select coalesce(max(bis), 0) from ${s} g where g.tse_id = ${ladenkasseTse.id})`))
    .groupBy(ladenkasseTse.id, ladenkasseTse.name);
  return rows.map((row) => ({ id: row.id, name: row.name, seit: row.seit! }));
}

/**
 * Nach Mitternacht oder, wenn der Server dann aus war, sobald er wieder läuft: sichert jede TSE mit Aufzeichnungen von
 * gestern oder früher. Läuft gerade ein Verkauf, wartet die Sicherung auf den nächsten Anlauf, denn ein Export hält die TSE auf.
 */
export async function sichereFaellige(actor: string, jetzt = new Date()): Promise<{ gesichert: number; fehler: string[] }> {
  const faellig = (await ungesichert()).filter(({ seit }) => today(seit) < today(jetzt));
  const ergebnis = { gesichert: 0, fehler: [] as string[] };
  for (const { id, name } of faellig) {
    if (await verkauftGerade(id)) continue;
    try {
      if (await sichereTse(actor, id)) ergebnis.gesichert += 1;
    } catch (error) {
      ergebnis.fehler.push(`Aufzeichnungen der TSE „${name}“ nicht gesichert: ${fehlertext(error)}`);
    }
  }
  return ergebnis;
}

async function verkauftGerade(tseId: string): Promise<boolean> {
  const kassen = await db.select({ id: ladenkassen.id }).from(ladenkassen).where(eq(ladenkassen.tseId, tseId));
  for (const { id } of kassen) if (await offenerVorgang(id)) return true;
  return false;
}

/** Sicherungen, in denen Aufzeichnungen aus diesem Bereich stehen */
export const sicherungenFuer = (tseId: string, von: number, bis: number): Promise<SicherungRow[]> =>
  db
    .select()
    .from(s)
    .where(and(eq(s.tseId, tseId), lte(s.von, bis), gte(s.bis, von)))
    .orderBy(asc(s.von));
