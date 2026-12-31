import {
  type Cents,
  entgeltName,
  type Kontenrahmen,
  POSTEN_TEILE,
  postenBankPosting,
  postenBewegungFehler,
  type PostenTeil,
  type PostingLine,
} from "@haben/core";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { posten, postenBewegungen } from "../../db/openbuch/posten.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { postenBestand } from "./bestand.ts";
import { PostenError } from "./fehler.ts";

/* Was einen Posten bewegt: eine Zuordnung im Bankabgleich, eine Zeile im Kassenbuch, eine Zahlung am Beleg oder eine eigene Buchung */

export type Posten = typeof posten.$inferSelect;

/** Ziel einer Zuordnung im Bankabgleich */
export const postenZielSchema = z.object({ postenId: z.uuid(), teil: z.enum(POSTEN_TEILE).default("kapital") });

/** Reisekosten nennen eine beschäftigte Person; ohne das Recht „Lohn“ gibt es sie nicht */
export const postenSichtbar = (art: Posten["art"]): boolean => art !== "reisekosten" || sichtDerAnfrage()("lohn");

/** Sperrt die Posten in fester Reihenfolge, bevor etwas geschrieben wird */
export async function sperrePosten(tx: Tx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0)
    await tx
      .select({ id: posten.id })
      .from(posten)
      .where(inArray(posten.id, [...ids]))
      .orderBy(asc(posten.id))
      .for("update");
}

/** Der Posten, gesperrt bis zum Ende der Transaktion */
export async function ladePosten(tx: Tx, id: string): Promise<Posten> {
  const [zeile] = await tx.select().from(posten).where(eq(posten.id, id)).for("update");
  if (!zeile || !postenSichtbar(zeile.art)) throw new PostenError("Den Posten gibt es nicht.");
  return zeile;
}

/** Lehnt eine Bewegung ab, die der Posten nicht hergibt, etwa mehr zurück als offen */
export async function bewegungPruefen(tx: Tx, zeile: Posten, teil: PostenTeil, amount: Cents): Promise<void> {
  const { bestand, ausgezahlt } = await postenBestand(zeile.id, tx);
  const fehler = postenBewegungFehler(zeile.art, teil, amount, bestand, ausgezahlt);
  if (fehler) throw new PostenError(`${zeile.bezeichnung}: ${fehler}`);
}

/** Buchungssatz eines Bankumsatzes auf den Posten, Betrag wie auf dem Konto; die Bewegung hängt `postenBewegung` nach der Zuordnung an */
export async function postenBuchung(
  tx: Tx,
  kontenrahmen: Kontenrahmen,
  { postenId, teil }: z.output<typeof postenZielSchema>,
  amount: Cents,
): Promise<{ lines: PostingLine[]; description: string; target: object }> {
  const zeile = await ladePosten(tx, postenId);
  await bewegungPruefen(tx, zeile, teil, amount);
  return { lines: postenBankPosting(zeile, amount, kontenrahmen, teil), description: postenText(zeile, teil), target: {} };
}

/** „Mietkaution Büro · Zinsen“, ohne Namen einer beschäftigten Person */
export const postenText = ({ bezeichnung, art }: Pick<Posten, "bezeichnung" | "art">, teil: PostenTeil = "kapital"): string =>
  teil === "zins" ? `${bezeichnung} · ${entgeltName(art)}` : bezeichnung;

type Quelle =
  | { allocationId: string }
  | { cashEntryId: string }
  | { belegzahlungId: string }
  /** Eigene Buchung, Kaution einer Ausgangsrechnung oder, ohne beides, was schon vor OpenBuch offen war */
  | { journalEntryId?: string; invoiceId?: string; datum: string; betrag: Cents; text: string; reversesId?: string };

export async function postenBewegung(tx: Tx, ziel: { postenId: string; teil?: PostenTeil }, quelle: Quelle): Promise<void> {
  await tx.insert(postenBewegungen).values({ postenId: ziel.postenId, teil: ziel.teil ?? "kapital", ...quelle });
}
