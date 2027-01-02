import { addDays, formatEuro } from "@haben/core";
import { and, desc, eq, lte, ne, notInArray, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { schema, type Tx } from "../../db/index.ts";
import { kartenBuchungen, kartenKonten } from "../../db/openbuch/karten.ts";
import { anfangsbestandEintragen } from "../bank/index.ts";
import { dasKonto, dieBuchungen, merkeKonto, type Quelle } from "./karten-stand.ts";

/*
 * Anfangsbestand eines Kartenkontos: immer gerechnet, das erste genannte Guthaben ohne die Buchungen, die seit dem ersten Tag schon
 * darin steckten. Damit zeigt OpenBuch denselben Stand wie der Anbieter, und was später nicht aufgeht, fällt auf.
 */

const t = schema.bankTransactions;

async function eingetragen(tx: Tx, kontoId: string) {
  const o = schema.bankOpeningBalances;
  const [stand] = await tx.select({ betrag: o.amount, stichtag: o.cutoff }).from(o).where(eq(o.bankAccountId, kontoId)).orderBy(desc(o.createdAt)).limit(1);
  return stand ?? null;
}

/** Steht etwas im Konto, das nicht aus diesem Abruf kommt? */
async function fremdes(tx: Tx, kontoId: string, anbieter: string): Promise<boolean> {
  const i = schema.bankImports;
  const [umsatz] = await tx
    .select({ id: t.id })
    .from(t)
    .innerJoin(i, eq(i.id, t.importId))
    .where(and(eq(t.bankAccountId, kontoId), notInArray(i.format, [`${anbieter}-api`, "ruecknahme"])))
    .limit(1);
  return umsatz !== undefined;
}

/**
 * Trägt den Anfangsbestand ein, sobald feststeht, was im ersten Guthaben steckte, und rechnet ihn nach jeder Änderung daran neu. Einen
 * von Hand eingetragenen lässt er stehen. Gibt Meldungen zurück
 */
export async function pflegeAnfangsbestand(tx: Tx, actor: string, quelle: Quelle, kontoId: string, name: string): Promise<string[]> {
  const k = kartenBuchungen;
  const [konto] = await tx.select().from(kartenKonten).where(dasKonto(quelle));
  if (!konto?.erstesAm || konto.erstesGuthaben === null || !konto.ersterTag) return [];
  const [darin] = await tx
    .select({
      summe: sql<string>`coalesce(sum(coalesce(${k.bewegt}, ${k.betrag}, 0)), 0)`,
      offen: sql<number>`count(*) filter (where ${k.stand} = 'wartet' and coalesce(${k.bewegt}, ${k.betrag}) is null)::int`,
    })
    .from(k)
    .where(and(dieBuchungen(quelle), ne(k.stand, "davor"), lte(k.gesehenAm, konto.erstesAm)));
  if (darin!.offen > 0) return [];
  const [betrag, stichtag] = [konto.erstesGuthaben - Number(darin!.summe), addDays(konto.ersterTag, -1)];
  const jetzt = await eingetragen(tx, kontoId);
  if (jetzt?.betrag === betrag && jetzt.stichtag === stichtag) return [];
  if (jetzt && (jetzt.betrag !== konto.anfangBetrag || jetzt.stichtag !== konto.anfangTag)) return [];
  if (await fremdes(tx, kontoId, quelle.anbieter)) return [];
  await anfangsbestandEintragen(tx, actor, kontoId, { stichtag, betrag });
  await merkeKonto(tx, quelle, { anfangTag: stichtag, anfangBetrag: betrag });
  return [
    `Anfangsbestand ${jetzt ? "jetzt " : ""}am ${formatDate(stichtag)}: ${formatEuro(betrag)}, errechnet aus dem Guthaben bei ${name} und den Umsätzen seitdem.`,
  ];
}
