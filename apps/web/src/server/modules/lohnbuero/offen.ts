import { type Cents, type Kontenrahmen, type LohnbueroArt, LOHNBUERO_KONTEN, mitMinderungen, offenVonNeu, zeilenImKontenrahmen } from "@haben/core";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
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

/** Zeilen auf den Konten dieser Arten in beiden Kontenrahmen: Ein Wechsel lässt offene Löhne auf den alten Konten stehen */
const aufKonten = (arten: readonly (ZuZahlen | Forderung)[]) =>
  or(
    ...(["SKR03", "SKR04"] as const).map((kr) =>
      and(
        eq(schema.journalEntries.kontenrahmen, kr),
        inArray(
          schema.journalLines.account,
          arten.map((art) => LOHNBUERO_KONTEN[kr][art]),
        ),
      ),
    ),
  );

export async function offeneLohnposten(kontenrahmen: Kontenrahmen, q: Db | Tx = db): Promise<OffeneLohnposten> {
  const konten = LOHNBUERO_KONTEN[kontenrahmen];
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const haben = sql<number>`sum(${l.credit} - ${l.debit})`.mapWith(Number);
  const heute = (r: { kontenrahmen: Kontenrahmen; account: string }) => zeilenImKontenrahmen(r.kontenrahmen, kontenrahmen, [r])![0]!.account;
  const salden = new Map<string, Cents>();
  for (const r of await q
    .select({ kontenrahmen: e.kontenrahmen, account: l.account, saldo: haben })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(aufKonten([...ZU_ZAHLEN, ...FORDERUNGEN]))
    .groupBy(e.kontenrahmen, l.account))
    salden.set(heute(r), (salden.get(heute(r)) ?? 0) + r.saldo);
  const buchungen = (
    await q
      .select({ kontenrahmen: e.kontenrahmen, account: l.account, sourceId: e.sourceId, datum: e.date, betrag: haben })
      .from(l)
      .innerJoin(e, eq(e.id, l.entryId))
      .where(and(inArray(e.sourceType, ["lohn", "lohnbuero"]), aufKonten(ZU_ZAHLEN)))
      .groupBy(e.kontenrahmen, l.account, e.sourceId, e.date)
      .orderBy(desc(e.date), desc(e.sourceId))
  ).map((r) => ({ ...r, account: heute(r) }));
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
