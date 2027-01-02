import type { Cents } from "@haben/core";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../../db/index.ts";
import {
  ladenkasseAbschluesse,
  ladenkasseAusfaelle,
  ladenkasseAusfallEnden,
  ladenkasseBons,
  ladenkasseBonZahlungen,
  ladenkassen,
  ladenkassePositionen,
  ladenkasseStreichungen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseTseSchritte,
  ladenkasseVorgaenge,
  ladenkasseZahlversuche,
} from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";

export type KasseRow = typeof ladenkassen.$inferSelect;
export type TagRow = typeof ladenkasseTage.$inferSelect;
export type VorgangRow = typeof ladenkasseVorgaenge.$inferSelect;
export type PositionRow = typeof ladenkassePositionen.$inferSelect;
export type ZahlversuchRow = typeof ladenkasseZahlversuche.$inferSelect;
export type SchrittRow = typeof ladenkasseTseSchritte.$inferSelect;
export type BonRow = typeof ladenkasseBons.$inferSelect;

/** Wer an der Kasse steht */
export interface Bediener {
  id: string;
  name: string;
}

export async function ladeKasse(id: string, q: Db | Tx = db) {
  const [row] = await q
    .select({ kasse: ladenkassen, tse: ladenkasseTse })
    .from(ladenkassen)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, ladenkassen.tseId))
    .where(eq(ladenkassen.id, id));
  if (!row) throw new LadenkasseError("Diese Kasse gibt es nicht.");
  return row;
}

/** Sperrt die Kasse bis zum Ende der Transaktion: Nummern und offene Vorgänge ändert immer nur einer */
export async function sperreKasse(tx: Tx, id: string): Promise<KasseRow> {
  const [row] = await tx.select().from(ladenkassen).where(eq(ladenkassen.id, id)).for("update");
  if (!row) throw new LadenkasseError("Diese Kasse gibt es nicht.");
  return row;
}

/** Der Kassentag ohne Abschluss */
export async function offenerTag(kasseId: string, q: Db | Tx = db): Promise<TagRow | undefined> {
  const [row] = await q
    .select({ tag: ladenkasseTage })
    .from(ladenkasseTage)
    .leftJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
    .where(and(eq(ladenkasseTage.kasseId, kasseId), isNull(ladenkasseAbschluesse.tagId)));
  return row?.tag;
}

/** Der Vorgang ohne Beleg */
export async function offenerVorgang(kasseId: string, q: Db | Tx = db): Promise<VorgangRow | undefined> {
  const [row] = await q
    .select({ vorgang: ladenkasseVorgaenge })
    .from(ladenkasseVorgaenge)
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.vorgangId, ladenkasseVorgaenge.id))
    .where(and(eq(ladenkasseVorgaenge.kasseId, kasseId), isNull(ladenkasseBons.vorgangId)));
  return row?.vorgang;
}

export async function ladeVorgang(id: string, q: Db | Tx = db): Promise<VorgangRow | undefined> {
  const [row] = await q.select().from(ladenkasseVorgaenge).where(eq(ladenkasseVorgaenge.id, id));
  return row;
}

export async function ladeBon(vorgangId: string, q: Db | Tx = db): Promise<BonRow | undefined> {
  const [row] = await q.select().from(ladenkasseBons).where(eq(ladenkasseBons.vorgangId, vorgangId));
  return row;
}

export async function ladeZahlversuch(vorgangId: string, q: Db | Tx = db): Promise<ZahlversuchRow | undefined> {
  const [row] = await q.select().from(ladenkasseZahlversuche).where(eq(ladenkasseZahlversuche.vorgangId, vorgangId));
  return row;
}

/** Zeilen eines Vorgangs in ihrer Reihenfolge, mit der Zeit, zu der eine gestrichen wurde */
export async function allePositionen(vorgangId: string, q: Db | Tx = db): Promise<(PositionRow & { gestrichenAm: Date | null })[]> {
  const rows = await q
    .select({ position: ladenkassePositionen, gestrichenAm: ladenkasseStreichungen.gestrichenAm })
    .from(ladenkassePositionen)
    .leftJoin(ladenkasseStreichungen, eq(ladenkasseStreichungen.positionId, ladenkassePositionen.id))
    .where(eq(ladenkassePositionen.vorgangId, vorgangId))
    .orderBy(asc(ladenkassePositionen.zeile));
  return rows.map(({ position, gestrichenAm }) => ({ ...position, gestrichenAm }));
}

export const geltendePositionen = async (vorgangId: string, q: Db | Tx = db) => (await allePositionen(vorgangId, q)).filter((p) => p.gestrichenAm === null);

export async function gelungenerSchritt(vorgangId: string, schritt: SchrittRow["schritt"], q: Db | Tx = db): Promise<SchrittRow | undefined> {
  const s = ladenkasseTseSchritte;
  const [row] = await q
    .select()
    .from(s)
    .where(and(eq(s.vorgangId, vorgangId), eq(s.schritt, schritt), eq(s.gelungen, true)));
  return row;
}

/** Der Ausfall, der gerade andauert, mit dem Grund, den die TSE zuletzt genannt hat */
export async function offenerAusfall(tseId: string, q: Db | Tx = db): Promise<typeof ladenkasseAusfaelle.$inferSelect | undefined> {
  const s = ladenkasseTseSchritte;
  const [row] = await q
    .select({
      ausfall: ladenkasseAusfaelle,
      zuletzt: sql<string>`(select s.fehler from ${s} s where s.tse_id = ${ladenkasseAusfaelle.tseId} and not s.gelungen and not s.abgelehnt order by s.beendet_am desc limit 1)`,
    })
    .from(ladenkasseAusfaelle)
    .leftJoin(ladenkasseAusfallEnden, eq(ladenkasseAusfallEnden.ausfallId, ladenkasseAusfaelle.id))
    .where(and(eq(ladenkasseAusfaelle.tseId, tseId), isNull(ladenkasseAusfallEnden.ausfallId)))
    .orderBy(asc(ladenkasseAusfaelle.beginn))
    .limit(1);
  return row && { ...row.ausfall, grund: row.zuletzt };
}

/** Der letzte gescheiterte Aufruf zu einem Vorgang selbst: Der Ausfall kann mit einem anderen Grund begonnen haben */
export const eigenerFehler = sql<
  string | null
>`(select s.fehler from ${ladenkasseTseSchritte} s where s.vorgang_id = ${ladenkasseVorgaenge.id} and not s.gelungen order by s.beendet_am desc limit 1)`;

/** Bargeld in der Kasse laut ihren Belegen: Anfang des Tages und alles, was bar dazukam oder wegging */
export async function bargeldstand(tag: TagRow, q: Db | Tx = db): Promise<Cents> {
  const [row] = await q
    .select({ summe: sql<string>`coalesce(sum(${ladenkasseBonZahlungen.betrag}), 0)` })
    .from(ladenkasseBonZahlungen)
    .innerJoin(ladenkasseVorgaenge, eq(ladenkasseVorgaenge.id, ladenkasseBonZahlungen.vorgangId))
    .where(and(eq(ladenkasseVorgaenge.tagId, tag.id), eq(ladenkasseBonZahlungen.art, "Bar")));
  return tag.anfangsbestand + Number(row?.summe ?? 0);
}

/** Abschluss vor dem nächsten Tag; sein Bestand ist dessen Anfang */
export async function letzterAbschluss(kasseId: string, q: Db | Tx = db) {
  const [row] = await q
    .select({ tag: ladenkasseTage, abschluss: ladenkasseAbschluesse })
    .from(ladenkasseAbschluesse)
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, ladenkasseAbschluesse.tagId))
    .where(eq(ladenkasseTage.kasseId, kasseId))
    .orderBy(desc(ladenkasseTage.zNummer))
    .limit(1);
  return row;
}

/** Bargeld, das jetzt in der Kasse liegt, auch zwischen zwei Kassentagen */
export async function bargeldJetzt(kasseId: string, q: Db | Tx = db): Promise<Cents> {
  const offen = await offenerTag(kasseId, q);
  return offen ? bargeldstand(offen, q) : ((await letzterAbschluss(kasseId, q))?.abschluss.bestand ?? 0);
}
