import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../../../db/index.ts";
import {
  ladenkasseAbschluesse,
  ladenkasseBons,
  ladenkasseBonSteuern,
  ladenkasseBonZahlungen,
  ladenkassePositionen,
  ladenkasseStreichungen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseTseSchritte,
  ladenkasseVorgaenge,
} from "../../../db/openbuch/ladenkasse.ts";
import { eigenerFehler } from "../ablauf/lesen.ts";

/* Abgeschlossene Kassentage mit allem, was dazu aufgezeichnet ist, für den Export an das Finanzamt */

const v = ladenkasseVorgaenge;
const b = ladenkasseBons;
const erster = alias(ladenkasseVorgaenge, "erster");
const ersterTag = alias(ladenkasseTage, "erster_tag");
const ersterAbschluss = alias(ladenkasseAbschluesse, "erster_abschluss");
const beginn = alias(ladenkasseTseSchritte, "beginn");
/** Ein Vorgang kann bei der TSE ein zweites Mal beginnen; für einen Beleg ohne Signatur zählt der letzte Beginn */
const letzterBeginn = sql`(select s.id from ${ladenkasseTseSchritte} s where s.vorgang_id = ${ladenkasseVorgaenge.id} and s.schritt = 'start' and s.gelungen
  order by s.created_at desc limit 1)`;

const bons = (tagIds: readonly string[]) =>
  db
    .select({
      vorgang: v,
      bon: b,
      ende: ladenkasseTseSchritte,
      beginn: { transaktion: beginn.transaktion, zeit: beginn.zeit },
      fehler: eigenerFehler,
      storniert: { nummer: erster.nummer, zNummer: ersterTag.zNummer, abschlussAm: ersterAbschluss.erstelltAm },
    })
    .from(v)
    .innerJoin(b, eq(b.vorgangId, v.id))
    .leftJoin(ladenkasseTseSchritte, eq(ladenkasseTseSchritte.id, b.schrittId))
    .leftJoin(beginn, eq(beginn.id, letzterBeginn))
    .leftJoin(erster, eq(erster.id, v.storniertId))
    .leftJoin(ersterTag, eq(ersterTag.id, erster.tagId))
    .leftJoin(ersterAbschluss, eq(ersterAbschluss.tagId, erster.tagId))
    .where(inArray(v.tagId, [...tagIds]))
    .orderBy(asc(v.nummer));

const positionen = (tagIds: readonly string[]) =>
  db
    .select({ position: ladenkassePositionen, gestrichenAm: ladenkasseStreichungen.gestrichenAm })
    .from(ladenkassePositionen)
    .innerJoin(v, eq(v.id, ladenkassePositionen.vorgangId))
    .leftJoin(ladenkasseStreichungen, eq(ladenkasseStreichungen.positionId, ladenkassePositionen.id))
    .where(inArray(v.tagId, [...tagIds]))
    .orderBy(asc(v.nummer), asc(ladenkassePositionen.zeile));

const steuern = (tagIds: readonly string[]) =>
  db
    .select({ steuer: ladenkasseBonSteuern })
    .from(ladenkasseBonSteuern)
    .innerJoin(v, eq(v.id, ladenkasseBonSteuern.vorgangId))
    .where(inArray(v.tagId, [...tagIds]));

const zahlungen = (tagIds: readonly string[]) =>
  db
    .select({ zahlung: ladenkasseBonZahlungen })
    .from(ladenkasseBonZahlungen)
    .innerJoin(v, eq(v.id, ladenkasseBonZahlungen.vorgangId))
    .where(inArray(v.tagId, [...tagIds]))
    .orderBy(asc(ladenkasseBonZahlungen.zeile));

export type Pruefbon = Awaited<ReturnType<typeof bons>>[number] & {
  positionen: (typeof ladenkassePositionen.$inferSelect & { gestrichen: boolean })[];
  steuern: (typeof ladenkasseBonSteuern.$inferSelect)[];
  zahlungen: (typeof ladenkasseBonZahlungen.$inferSelect)[];
};

export interface Prueftag {
  tag: typeof ladenkasseTage.$inferSelect;
  abschluss: typeof ladenkasseAbschluesse.$inferSelect;
  bons: Pruefbon[];
}

function gruppiert<T>(zeilen: readonly T[], schluessel: (zeile: T) => string): Map<string, T[]> {
  const gruppen = new Map<string, T[]>();
  for (const zeile of zeilen) {
    const gruppe = gruppen.get(schluessel(zeile));
    if (gruppe) gruppe.push(zeile);
    else gruppen.set(schluessel(zeile), [zeile]);
  }
  return gruppen;
}

/** Abschlüsse einer Kasse, deren Kassentag im Zeitraum liegt */
export const abschluesseVon = (kasseId: string, von: string, bis: string) =>
  db
    .select({ tag: ladenkasseTage, abschluss: ladenkasseAbschluesse })
    .from(ladenkasseTage)
    .innerJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
    .where(and(eq(ladenkasseTage.kasseId, kasseId), gte(ladenkasseTage.tag, von), lte(ladenkasseTage.tag, bis)))
    .orderBy(asc(ladenkasseTage.zNummer));

export async function ladePrueftage(abschluesse: Awaited<ReturnType<typeof abschluesseVon>>): Promise<Prueftag[]> {
  const ids = abschluesse.map(({ tag }) => tag.id);
  if (ids.length === 0) return [];
  const [alleBons, allePositionen, alleSteuern, alleZahlungen] = await Promise.all([bons(ids), positionen(ids), steuern(ids), zahlungen(ids)]);
  const jeTag = gruppiert(alleBons, ({ vorgang }) => vorgang.tagId);
  const zeilen = gruppiert(allePositionen, ({ position }) => position.vorgangId);
  const jeSteuer = gruppiert(alleSteuern, ({ steuer }) => steuer.vorgangId);
  const jeZahlung = gruppiert(alleZahlungen, ({ zahlung }) => zahlung.vorgangId);
  return abschluesse.map(({ tag, abschluss }) => ({
    tag,
    abschluss,
    bons: (jeTag.get(tag.id) ?? []).map((bon) => ({
      ...bon,
      positionen: (zeilen.get(bon.vorgang.id) ?? []).map(({ position, gestrichenAm }) => ({ ...position, gestrichen: gestrichenAm !== null })),
      steuern: (jeSteuer.get(bon.vorgang.id) ?? []).map(({ steuer }) => steuer),
      zahlungen: (jeZahlung.get(bon.vorgang.id) ?? []).map(({ zahlung }) => zahlung),
    })),
  }));
}

export const ladeTseVon = async (tage: readonly Prueftag[]): Promise<Map<string, typeof ladenkasseTse.$inferSelect>> => {
  const ids = [...new Set(tage.flatMap(({ bons: belege }) => belege.map(({ vorgang }) => vorgang.tseId)))];
  const rows = ids.length > 0 ? await db.select().from(ladenkasseTse).where(inArray(ladenkasseTse.id, ids)) : [];
  return new Map(rows.map((row) => [row.id, row]));
};
