import { and, asc, desc, eq, gte, isNotNull, lte, min, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { ladenkassen, ladenkasseSicherungen, ladenkasseTse, ladenkasseTseSchritte } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { storeFile } from "../../../storage.ts";
import { today } from "../../../today.ts";
import { offenerTag, offenerVorgang } from "../ablauf/lesen.ts";
import { inReihe } from "../ablauf/reihe.ts";
import { LadenkasseError } from "../fehler.ts";
import type { TseExport } from "../tse/schnittstelle.ts";
import { laufendeUhr, type TseRow, verbindungZu } from "../tse/verbinden.ts";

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

/** Holt, was seit der letzten Sicherung dazukam. Ohne Neues passiert nichts. Eine TSE im Drucker braucht dafür ihre Admin-PIN */
export async function sichereTse(actor: string, tseId: string, adminPin?: string, jetzt = new Date()): Promise<boolean> {
  return inReihe(`tse:${tseId}`, async () => {
    const [tse] = await db.select().from(ladenkasseTse).where(eq(ladenkasseTse.id, tseId));
    if (!tse?.seriennummer) throw new LadenkasseError("Diese TSE ist nicht eingerichtet.");
    // Solange sie ihre Aufzeichnungen ausgibt, signiert eine TSE im Drucker nicht
    if (tse.art === "epson" && (await offenerTagAnTse(tseId)))
      throw new LadenkasseError("Sichere diese TSE nach dem Tagesabschluss, solange signiert sie nicht.");
    const ergebnis = await verbindungZu(tse, { adminPin, uhr: laufendeUhr(jetzt) }).exportiere(((await letzteSicherung(tseId))?.bis ?? 0) + 1);
    if (!ergebnis) return false;
    await legeExportAb(actor, tse, ergebnis);
    return true;
  });
}

/** TSE mit Aufzeichnungen, die noch nicht im Archiv liegen, und wie alt die älteste davon ist */
export async function ungesichert(): Promise<{ id: string; art: TseRow["art"]; name: string; seit: Date }[]> {
  const t = ladenkasseTseSchritte;
  const rows = await db
    .select({ id: ladenkasseTse.id, art: ladenkasseTse.art, name: ladenkasseTse.name, seit: min(t.beendetAm) })
    .from(ladenkasseTse)
    .innerJoin(t, and(eq(t.tseId, ladenkasseTse.id), eq(t.gelungen, true), isNotNull(t.zaehler)))
    .where(sql`${t.zaehler} > (select coalesce(max(bis), 0) from ${s} g where g.tse_id = ${ladenkasseTse.id})`)
    .groupBy(ladenkasseTse.id, ladenkasseTse.art, ladenkasseTse.name);
  return rows.map((row) => ({ ...row, seit: row.seit! }));
}

/**
 * Nach Mitternacht oder, wenn der Server dann aus war, sobald er wieder läuft: sichert jede TSE mit Aufzeichnungen von
 * gestern oder früher. Läuft gerade ein Verkauf, wartet die Sicherung auf den nächsten Anlauf, denn ein Export hält die TSE auf.
 */
export async function sichereFaellige(actor: string, jetzt = new Date()): Promise<{ gesichert: number; fehler: string[] }> {
  // Eine TSE im Drucker liest nur der Inhaber aus, mit seiner Admin-PIN
  const faellig = (await ungesichert()).filter(({ art, seit }) => art === "fiskaly" && today(seit) < today(jetzt));
  const ergebnis = { gesichert: 0, fehler: [] as string[] };
  for (const { id, name } of faellig) {
    if (await verkauftGerade(id)) continue;
    try {
      if (await sichereTse(actor, id, undefined, jetzt)) ergebnis.gesichert += 1;
    } catch (error) {
      ergebnis.fehler.push(`Aufzeichnungen der TSE „${name}“ nicht gesichert: ${fehlertext(error)}`);
    }
  }
  return ergebnis;
}

const kassenAnTse = (tseId: string) => db.select({ id: ladenkassen.id }).from(ladenkassen).where(eq(ladenkassen.tseId, tseId));

export async function verkauftGerade(tseId: string): Promise<boolean> {
  for (const { id } of await kassenAnTse(tseId)) if (await offenerVorgang(id)) return true;
  return false;
}

async function offenerTagAnTse(tseId: string): Promise<boolean> {
  for (const { id } of await kassenAnTse(tseId)) if (await offenerTag(id)) return true;
  return false;
}

/** Sicherungen, in denen Aufzeichnungen aus diesem Bereich stehen. Eine TSE im Drucker gibt immer alles aus: Was eine spätere enthält, fehlt */
export async function sicherungenFuer(tseId: string, von: number, bis: number): Promise<SicherungRow[]> {
  const rows = await db
    .select()
    .from(s)
    .where(and(eq(s.tseId, tseId), lte(s.von, bis), gte(s.bis, von)))
    .orderBy(asc(s.von), asc(s.bis));
  return rows.filter((row) => !rows.some((andere) => andere.von <= row.von && andere.bis > row.bis));
}
