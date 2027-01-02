import type { Cents } from "@haben/core";
import { and, asc, eq, gte, isNotNull, ne, or, type SQL } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { ladenkasseKartenzahlungen } from "../../../db/openbuch/ladenkasse-karte.ts";
import { ladenkasseTage, ladenkasseVorgaenge, ladenkasseZahlversuche } from "../../../db/openbuch/ladenkasse.ts";
import { today } from "../../../today.ts";

/** Kartenzahlung, die kein Gerät bestätigt hat, obwohl zu der Kasse eines gehört: So ließe sich Bargeld als Karte verbuchen */
export interface KarteOhneGeraet {
  nummer: number;
  tag: string;
  betrag: Cents;
  bediener: string;
  grund: string;
}

const AM_GERAET_NACHGESEHEN = "Der Anbieter wusste nichts, der Kassierer hat am Gerät nachgesehen und „bezahlt“ gewählt.";

export async function kartenOhneGeraet(bedingung: SQL | undefined): Promise<KarteOhneGeraet[]> {
  const [v, z, k] = [ladenkasseVorgaenge, ladenkasseZahlversuche, ladenkasseKartenzahlungen];
  const rows = await db
    .select({ nummer: v.nummer, tag: ladenkasseTage.tag, betrag: z.summe, bediener: v.bediener, grund: z.ohneGeraet })
    .from(v)
    .innerJoin(ladenkasseTage, eq(ladenkasseTage.id, v.tagId))
    .innerJoin(z, eq(z.vorgangId, v.id))
    .leftJoin(k, and(eq(k.vorgangId, v.id), eq(k.stand, "bezahlt"), isNotNull(k.entschiedenVon)))
    .where(and(eq(z.ergebnis, "beleg"), or(ne(z.ohneGeraet, ""), isNotNull(k.id)), bedingung))
    .orderBy(asc(v.nummer));
  return rows.map((row) => ({ ...row, grund: row.grund || AM_GERAET_NACHGESEHEN }));
}

const DREISSIG_TAGE = 30 * 24 * 60 * 60_000;

/** Für den Inhaber beim Abschluss: die der letzten 30 Tage an dieser Kasse */
export const letzteKartenOhneGeraet = (kasseId: string, jetzt = new Date()): Promise<KarteOhneGeraet[]> =>
  kartenOhneGeraet(and(eq(ladenkasseTage.kasseId, kasseId), gte(ladenkasseTage.tag, today(new Date(jetzt.getTime() - DREISSIG_TAGE)))));
