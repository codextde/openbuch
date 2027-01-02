import type { Cents } from "@haben/core";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../../db/index.ts";
import { ladenkasseAbschluesse, ladenkasseBons, ladenkasseBonZahlungen, ladenkasseTage, ladenkasseVorgaenge } from "../../db/openbuch/ladenkasse.ts";
import { offeneBuchungen } from "./ablauf/buchen.ts";
import { bargeldstand, offenerTag } from "./ablauf/lesen.ts";

/* Was an einem Kassentag verkauft wurde: vor dem Abschluss zum Zählen, danach zum Nachsehen */

const v = ladenkasseVorgaenge;
const erster = alias(ladenkasseVorgaenge, "erster");

export interface Tagesumsatz {
  bar: Cents;
  karte: Cents;
  /** Verkäufe und Stornos */
  belege: number;
}
const NICHTS: Tagesumsatz = { bar: 0, karte: 0, belege: 0 };

/** Verkauftes je Kassentag, Stornos abgezogen. Geldbewegungen und bezahlte Rechnungen sind kein Umsatz */
async function umsatzJeTag(tagIds: readonly string[]): Promise<Map<string, Tagesumsatz>> {
  if (tagIds.length === 0) return new Map();
  const rows = await db
    .select({ tagId: v.tagId, art: ladenkasseBonZahlungen.art, betrag: sql<string>`sum(${ladenkasseBonZahlungen.betrag})`, belege: count() })
    .from(v)
    .innerJoin(ladenkasseBons, and(eq(ladenkasseBons.vorgangId, v.id), eq(ladenkasseBons.ergebnis, "beleg")))
    .innerJoin(ladenkasseBonZahlungen, eq(ladenkasseBonZahlungen.vorgangId, v.id))
    .leftJoin(erster, eq(erster.id, v.storniertId))
    .where(and(inArray(v.tagId, [...tagIds]), eq(sql`coalesce(${erster.art}, ${v.art})`, "verkauf")))
    .groupBy(v.tagId, ladenkasseBonZahlungen.art);
  const je = new Map<string, Tagesumsatz>();
  for (const { tagId, art, betrag, belege } of rows) {
    const da = je.get(tagId) ?? NICHTS;
    je.set(tagId, { ...da, [art === "Bar" ? "bar" : "karte"]: Number(betrag), belege: da.belege + belege });
  }
  return je;
}

export interface Zaehlstand {
  tag: string;
  zNummer: number;
  anfangsbestand: Cents;
  bestand: Cents;
  umsatz: Tagesumsatz;
}

/** Der offene Kassentag mit dem Bargeld, das darin liegen müsste; null, wenn seit dem letzten Abschluss nichts war */
export async function zaehlstand(kasseId: string): Promise<Zaehlstand | null> {
  const tag = await offenerTag(kasseId);
  if (!tag) return null;
  const [bestand, umsaetze] = await Promise.all([bargeldstand(tag), umsatzJeTag([tag.id])]);
  return { tag: tag.tag, zNummer: tag.zNummer, anfangsbestand: tag.anfangsbestand, bestand, umsatz: umsaetze.get(tag.id) ?? NICHTS };
}

export interface Abschlusszeile {
  id: string;
  zNummer: number;
  tag: string;
  erstelltAm: Date;
  bestand: Cents;
  gezaehlt: Cents | null;
  umsatz: Tagesumsatz;
  /** Steht noch nicht im Kassenbuch; eine Testkasse bucht nie und lässt nichts offen */
  offen: boolean;
}

/** Die letzten Abschlüsse einer Kasse, der neueste zuerst */
export async function letzteAbschluesse(kasseId: string): Promise<Abschlusszeile[]> {
  const a = ladenkasseAbschluesse;
  const rows = await db
    .select({ id: a.tagId, zNummer: ladenkasseTage.zNummer, tag: ladenkasseTage.tag, erstelltAm: a.erstelltAm, bestand: a.bestand, gezaehlt: a.gezaehlt })
    .from(a)
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, a.tagId))
    .where(eq(ladenkasseTage.kasseId, kasseId))
    .orderBy(desc(ladenkasseTage.zNummer))
    .limit(31);
  const [umsaetze, offene] = await Promise.all([umsatzJeTag(rows.map((r) => r.id)), offeneBuchungen()]);
  const offen = new Set(offene.map((o) => o.id));
  return rows.map((r) => ({ ...r, umsatz: umsaetze.get(r.id) ?? NICHTS, offen: offen.has(r.id) }));
}
