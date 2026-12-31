import { type Cents, type Kontenrahmen, type LohnbueroArt, LOHNBUERO_KONTEN, mitMinderungen, offenVonNeu } from "@haben/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

/*
 * Was von den Lohnbuchungen noch zu zahlen ist. Eine Zahlung im Bankabgleich zeigt auf keine Buchung, sie mindert den Saldo des
 * Kontos; er gehört deshalb den jüngsten Buchungen, wie in der Liquiditätsvorschau (offenVonNeu). Auf denselben Konten stehen
 * auch die eigenen Lohnabrechnungen.
 */

export const ZU_ZAHLEN = ["netto", "lohnsteuer", "sozialversicherung", "vermoegensbildung", "einbehalt"] as const satisfies readonly LohnbueroArt[];
export type ZuZahlen = (typeof ZU_ZAHLEN)[number];
const FORDERUNGEN = ["vorschuss", "aagForderung", "kugForderung"] as const satisfies readonly LohnbueroArt[];
export type Forderung = (typeof FORDERUNGEN)[number];

export interface OffeneLohnposten {
  /** Offener Betrag je Konto insgesamt; negativ = überzahlt */
  gesamt: Record<ZuZahlen, Cents>;
  /** Was dir Beschäftigte, Krankenkassen und die Agentur für Arbeit noch schulden */
  forderungen: Record<Forderung, Cents>;
  /** Offener Teil einer Lohnbuchung oder Lohnabrechnung */
  von: (sourceId: string, art: ZuZahlen) => Cents;
  /** Was sie zu zahlen gibt, gemindert um spätere Nachberechnungen mit Minus */
  betrag: (sourceId: string, art: ZuZahlen) => Cents;
}

export async function offeneLohnposten(kontenrahmen: Kontenrahmen, q: Db | Tx = db): Promise<OffeneLohnposten> {
  const konten = LOHNBUERO_KONTEN[kontenrahmen];
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const haben = sql<number>`sum(${l.credit} - ${l.debit})`.mapWith(Number);
  const salden = new Map(
    (
      await q
        .select({ account: l.account, saldo: haben })
        .from(l)
        .innerJoin(e, eq(e.id, l.entryId))
        .where(
          and(
            eq(e.kontenrahmen, kontenrahmen),
            inArray(
              l.account,
              [...ZU_ZAHLEN, ...FORDERUNGEN].map((art) => konten[art]),
            ),
          ),
        )
        .groupBy(l.account)
    ).map((r) => [r.account, r.saldo]),
  );
  const buchungen = await q
    .select({ account: l.account, sourceId: e.sourceId, datum: e.date, betrag: haben })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(
      and(
        eq(e.kontenrahmen, kontenrahmen),
        inArray(e.sourceType, ["lohn", "lohnbuero"]),
        inArray(
          l.account,
          ZU_ZAHLEN.map((art) => konten[art]),
        ),
      ),
    )
    .groupBy(l.account, e.sourceId, e.date)
    .orderBy(desc(e.date), desc(e.sourceId));
  const offen = new Map<string, { offen: Cents; betrag: Cents }>();
  for (const art of ZU_ZAHLEN) {
    const eigene = buchungen.filter((b) => b.account === konten[art] && b.betrag !== 0);
    const betraege = mitMinderungen(eigene.map((b) => b.betrag));
    const verteilt = offenVonNeu(salden.get(konten[art]) ?? 0, betraege);
    eigene.forEach((b, i) => {
      offen.set(`${b.sourceId}|${art}`, { offen: verteilt.offen[i]!, betrag: betraege[i]! });
    });
  }
  return {
    gesamt: Object.fromEntries(ZU_ZAHLEN.map((art) => [art, salden.get(konten[art]) ?? 0])) as Record<ZuZahlen, Cents>,
    forderungen: Object.fromEntries(FORDERUNGEN.map((art) => [art, -(salden.get(konten[art]) ?? 0) || 0])) as Record<Forderung, Cents>,
    von: (sourceId, art) => offen.get(`${sourceId}|${art}`)?.offen ?? 0,
    betrag: (sourceId, art) => offen.get(`${sourceId}|${art}`)?.betrag ?? 0,
  };
}
