import { type Kassenbon, TSE_ABBRUCH_DATEN } from "@haben/core";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Db, type Tx } from "../../db/index.ts";
import {
  ladenkasseAusfaelle,
  ladenkasseBons,
  ladenkasseBonSteuern,
  ladenkasseBonZahlungen,
  ladenkassen,
  ladenkasseTage,
  ladenkasseTse,
  ladenkasseTseSchritte,
  ladenkasseVorgaenge,
} from "../../db/openbuch/ladenkasse.ts";
import { geltendePositionen } from "./ablauf/lesen.ts";
import { signaturVon } from "./ablauf/signieren.ts";
import { LadenkasseError } from "./fehler.ts";

/* Belege lesen: einer vollständig, wie er gedruckt wird, und alle für die Liste */

const v = ladenkasseVorgaenge;
const b = ladenkasseBons;

/** Ein Beleg mit allem, was darauf steht. Firma und Kasse kommen aus dem Kassentag, nicht aus den heutigen Einstellungen */
export async function ladeKassenbon(vorgangId: string, q: Db | Tx = db): Promise<Kassenbon> {
  const [row] = await q
    .select({ vorgang: v, bon: b, tag: ladenkasseTage, tse: ladenkasseTse, schritt: ladenkasseTseSchritte })
    .from(v)
    .innerJoin(b, eq(b.vorgangId, v.id))
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, v.tagId))
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, v.tseId))
    .leftJoin(ladenkasseTseSchritte, eq(ladenkasseTseSchritte.id, b.schrittId))
    .where(eq(v.id, vorgangId));
  if (!row) throw new LadenkasseError("Diesen Beleg gibt es nicht.");
  const { vorgang, bon, tag, tse, schritt } = row;
  const abgebrochen = bon.vorgangsdaten === TSE_ABBRUCH_DATEN;
  const { firma, kasse } = tag.stammdaten;
  const [steuern, zahlungen, positionen, storniert] = await Promise.all([
    q.select().from(ladenkasseBonSteuern).where(eq(ladenkasseBonSteuern.vorgangId, vorgangId)),
    q.select().from(ladenkasseBonZahlungen).where(eq(ladenkasseBonZahlungen.vorgangId, vorgangId)).orderBy(asc(ladenkasseBonZahlungen.zeile)),
    abgebrochen ? [] : geltendePositionen(vorgangId, q),
    vorgang.storniertId
      ? q.select({ nummer: v.nummer, ende: b.beendetAm }).from(v).innerJoin(b, eq(b.vorgangId, v.id)).where(eq(v.id, vorgang.storniertId))
      : [],
  ]);
  const erster = storniert[0];
  return {
    firma,
    kasse,
    art: vorgang.art,
    abgebrochen,
    nummer: vorgang.nummer,
    zNummer: tag.zNummer,
    beginn: vorgang.begonnenAm.toISOString(),
    ende: bon.beendetAm.toISOString(),
    positionen: positionen.map(({ text, menge, einheit, einzelpreis, betrag, steuer }) => ({ text, menge, einheit, einzelpreis, betrag, steuer })),
    steuern: steuern.map(({ steuer, brutto, netto, ust }) => ({ steuer, brutto, netto, ust })),
    summe: bon.summe,
    zahlungen: zahlungen.map((z) => ({ name: z.art === "Bar" || z.name === "Karte" ? z.name : `Karte (${z.name})`, betrag: z.betrag })),
    gegeben: bon.gegeben,
    tse: schritt ? { ...signaturVon(kasse.seriennummer, tse, schritt), seriennummer: tse.seriennummer! } : null,
    storniert: erster ? { nummer: erster.nummer, ende: erster.ende.toISOString() } : null,
    rechnung: vorgang.rechnungId ? (positionen[0]?.text ?? "").replace(/^Rechnung /, "") : null,
    test: tse.umgebung !== "echt",
  };
}

export interface Belegangaben {
  bediener: string;
  notiz: string;
  zahlart: string;
  /** Beleg, den dieser storniert */
  storniert: { id: string; nummer: number } | null;
  /** Beleg, der diesen storniert */
  storniertMit: { id: string; nummer: number } | null;
}

/** Was zu einem Beleg gehört, aber nicht darauf steht */
export async function ladeBelegangaben(vorgangId: string): Promise<Belegangaben> {
  const [vorgang] = await db.select({ bediener: v.bediener, notiz: v.notiz, storniertId: v.storniertId }).from(v).where(eq(v.id, vorgangId));
  if (!vorgang) throw new LadenkasseError("Diesen Beleg gibt es nicht.");
  const kurz = { id: v.id, nummer: v.nummer };
  const [zahlungen, davor, danach] = await Promise.all([
    db.select({ name: ladenkasseBonZahlungen.name }).from(ladenkasseBonZahlungen).where(eq(ladenkasseBonZahlungen.vorgangId, vorgangId)),
    vorgang.storniertId ? db.select(kurz).from(v).where(eq(v.id, vorgang.storniertId)) : [],
    db.select(kurz).from(v).where(eq(v.storniertId, vorgangId)),
  ]);
  return { bediener: vorgang.bediener, notiz: vorgang.notiz, zahlart: zahlungen[0]?.name ?? "", storniert: davor[0] ?? null, storniertMit: danach[0] ?? null };
}

export interface BelegZeile {
  id: string;
  kasseId: string;
  kasse: string;
  nummer: number;
  zNummer: number;
  art: (typeof v.$inferSelect)["art"];
  abgebrochen: boolean;
  ende: Date;
  bediener: string;
  summe: number;
  zahlart: string;
  ausfall: string | null;
  /** Beleg, der diesen storniert */
  storniertMit: number | null;
  notiz: string;
  test: boolean;
}

export interface BelegFilter {
  kasseId?: string | undefined;
  von?: string | undefined;
  bis?: string | undefined;
  suche?: string | undefined;
  /** Nur Belege vor dieser Nummer, für „Weitere anzeigen“ */
  seite: number;
  /** Für den Kassierer: der laufende Kassentag, und ältere Belege nur mit ihrer genauen Nummer */
  nurOffenerTag?: boolean;
}

/** Was nach dem Bezahlen auf dem Bildschirm steht */
export async function kurzbeleg(vorgangId: string) {
  const bon = await ladeKassenbon(vorgangId);
  return { id: vorgangId, nummer: bon.nummer, summe: bon.summe, gegeben: bon.gegeben, zahlart: bon.zahlungen[0]?.name ?? "", tseAusgefallen: bon.tse === null };
}

const JE_SEITE = 50;
const folge = alias(ladenkasseVorgaenge, "folge");

/** Belege, die neuesten zuerst */
export async function listeBelege({
  kasseId,
  von,
  bis,
  suche,
  seite,
  nurOffenerTag = false,
}: BelegFilter): Promise<{ belege: BelegZeile[]; weitere: boolean }> {
  const muster = suche?.trim();
  const mitNummer = muster && /^\d{1,9}$/.test(muster) ? eq(v.nummer, Number(muster)) : undefined;
  const bedingungen: (SQL | undefined)[] = [
    nurOffenerTag ? or(mitNummer, sql`not exists (select 1 from openbuch_ladenkasse_abschluesse a where a.tag_id = ${v.tagId})`) : undefined,
    kasseId ? eq(v.kasseId, kasseId) : undefined,
    von ? gte(ladenkasseTage.tag, von) : undefined,
    bis ? lte(ladenkasseTage.tag, bis) : undefined,
    muster
      ? or(
          mitNummer,
          ilike(v.notiz, `%${muster}%`),
          sql`exists (select 1 from openbuch_ladenkasse_positionen p where p.vorgang_id = ${v.id} and p.text ilike ${`%${muster}%`})`,
        )
      : undefined,
  ];
  const rows = await db
    .select({
      id: v.id,
      kasseId: v.kasseId,
      kasse: ladenkassen.name,
      nummer: v.nummer,
      zNummer: ladenkasseTage.zNummer,
      art: v.art,
      ergebnis: b.ergebnis,
      ende: b.beendetAm,
      bediener: v.bediener,
      summe: b.summe,
      ausfall: ladenkasseAusfaelle.grund,
      storniertMit: folge.nummer,
      notiz: v.notiz,
      umgebung: ladenkasseTse.umgebung,
    })
    .from(v)
    .innerJoin(b, eq(b.vorgangId, v.id))
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, v.tagId))
    .innerJoin(ladenkassen, eq(ladenkassen.id, v.kasseId))
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, v.tseId))
    .leftJoin(ladenkasseAusfaelle, eq(ladenkasseAusfaelle.id, b.ausfallId))
    .leftJoin(folge, eq(folge.storniertId, v.id))
    .where(and(...bedingungen))
    .orderBy(desc(b.beendetAm), desc(v.nummer))
    .limit(JE_SEITE + 1)
    .offset(seite * JE_SEITE);
  const sichtbar = rows.slice(0, JE_SEITE);
  const zahlungen = sichtbar.length
    ? await db
        .select({ vorgangId: ladenkasseBonZahlungen.vorgangId, name: ladenkasseBonZahlungen.name })
        .from(ladenkasseBonZahlungen)
        .where(
          inArray(
            ladenkasseBonZahlungen.vorgangId,
            sichtbar.map((r) => r.id),
          ),
        )
    : [];
  return {
    belege: sichtbar.map(({ ergebnis, umgebung, ...r }) => ({
      ...r,
      abgebrochen: ergebnis === "abbruch",
      zahlart: zahlungen.find((z) => z.vorgangId === r.id)?.name ?? "",
      test: umgebung !== "echt",
    })),
    weitere: rows.length > JE_SEITE,
  };
}
