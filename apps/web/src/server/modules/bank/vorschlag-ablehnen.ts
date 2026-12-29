import { buchungsSchluessel, type DirectSuggestion, gegenparteiSchluessel } from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { vorschlagAbgelehnt } from "../../db/openbuch/bankabgleich.ts";
import { BankError } from "./bank-error.ts";

/*
 * „Vorschlag ablehnen“: Ein abgelehnter Posten oder eine abgelehnte Buchungsart kommt für diesen Umsatz nicht wieder, weder
 * als Vorschlag noch ohne Klick. Von Hand lässt sich beides weiter zuordnen. Ist dieselbe Buchungsart bei einer Gegenpartei
 * zweimal abgelehnt, schlägt OpenBuch sie dort nicht mehr aus früheren Buchungen vor.
 */

const LERNEN_ENDET_NACH = 2;

export const ablehnenSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("posten"), transactionId: z.uuid(), ziel: z.uuid() }),
  /** `ziel`: buchungsSchluessel des Vorschlags */
  z.object({ art: z.literal("buchung"), transactionId: z.uuid(), ziel: z.string().min(1).max(200) }),
]);

export async function lehneVorschlagAb(actor: string, { art, transactionId, ziel }: z.infer<typeof ablehnenSchema>): Promise<void> {
  await withActor(actor, async (tx) => {
    const t = schema.bankTransactions;
    const [umsatz] = await tx.select({ counterpartyIban: t.counterpartyIban, counterpartyName: t.counterpartyName }).from(t).where(eq(t.id, transactionId));
    if (!umsatz) throw new BankError("Umsatz nicht gefunden.");
    await tx
      .insert(vorschlagAbgelehnt)
      .values({ transactionId, art, ziel, gegenpartei: art === "buchung" ? gegenparteiSchluessel(umsatz) : null })
      .onConflictDoNothing();
  });
}

const paar = (transactionId: string, ziel: string) => `${transactionId}|${ziel}`;

/** Abgelehnte Posten dieser Umsätze */
export async function abgelehntePosten(ids: readonly string[], q: Db | Tx = db): Promise<(transactionId: string, postenId: string) => boolean> {
  const v = vorschlagAbgelehnt;
  const zeilen =
    ids.length === 0
      ? []
      : await q
          .select({ transactionId: v.transactionId, ziel: v.ziel })
          .from(v)
          .where(and(eq(v.art, "posten"), inArray(v.transactionId, [...ids])));
  const paare = new Set(zeilen.map((z) => paar(z.transactionId, z.ziel)));
  return (transactionId, postenId) => paare.has(paar(transactionId, postenId));
}

type Umsatz = { id: string; counterpartyIban: string | null; counterpartyName: string };

/** Lässt abgelehnte Buchungsarten weg; `gelernt`: aus früheren Buchungen, dann zählen auch die Ablehnungen an anderen Umsätzen der Gegenpartei */
export type OhneAbgelehnte = <V extends DirectSuggestion>(umsatz: Umsatz, vorschlag: V | null | undefined, gelernt?: boolean) => V | null;

export async function ohneAbgelehnteBuchungen(umsaetze: readonly Umsatz[], q: Db | Tx = db): Promise<OhneAbgelehnte> {
  if (umsaetze.length === 0) return (_umsatz, vorschlag) => vorschlag ?? null;
  const v = vorschlagAbgelehnt;
  const ids = umsaetze.map((u) => u.id);
  const parteien = [...new Set(umsaetze.flatMap((u) => gegenparteiSchluessel(u) ?? []))];
  const [eigene, haeufige] = await Promise.all([
    q
      .select({ transactionId: v.transactionId, ziel: v.ziel })
      .from(v)
      .where(and(eq(v.art, "buchung"), inArray(v.transactionId, ids))),
    parteien.length === 0
      ? []
      : q
          .select({ gegenpartei: v.gegenpartei, ziel: v.ziel })
          .from(v)
          .where(and(eq(v.art, "buchung"), inArray(v.gegenpartei, parteien)))
          .groupBy(v.gegenpartei, v.ziel)
          .having(sql`count(*) >= ${LERNEN_ENDET_NACH}`),
  ]);
  const paare = new Set(eigene.map((z) => paar(z.transactionId, z.ziel)));
  const beendet = new Set(haeufige.map((z) => paar(z.gegenpartei!, z.ziel)));
  return (umsatz, vorschlag, gelernt = false) => {
    if (!vorschlag) return null;
    const ziel = buchungsSchluessel(vorschlag);
    if (paare.has(paar(umsatz.id, ziel))) return null;
    const partei = gelernt ? gegenparteiSchluessel(umsatz) : null;
    return partei && beendet.has(paar(partei, ziel)) ? null : vorschlag;
  };
}
