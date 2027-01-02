import { addDays, type Cents, formatEuro } from "@haben/core";
import { and, desc, eq, gt, lte, min, notInArray, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { bankDuplicateConfirmedSql } from "../../db/bank-open.ts";
import { schema, type Tx } from "../../db/index.ts";
import { anfangsbestandEintragen, type Umgedreht } from "../bank/index.ts";
import { type KartenKonto, merkeKonto, type Quelle } from "./karten-stand.ts";

/*
 * Anfangsbestand aus dem Guthaben beim Anbieter: Damit zeigt OpenBuch denselben Stand. Nur für ein Konto, in dem sonst nichts steht,
 * und nie über einen Anfangsbestand, den jemand eingetragen hat. Geht der erste Tag später zurück oder dreht eine Antwort Umsätze um,
 * rechnet OpenBuch seinen eigenen nach.
 */

const t = schema.bankTransactions;

async function eingetragen(tx: Tx, kontoId: string) {
  const o = schema.bankOpeningBalances;
  const [stand] = await tx.select({ betrag: o.amount, stichtag: o.cutoff }).from(o).where(eq(o.bankAccountId, kontoId)).orderBy(desc(o.createdAt)).limit(1);
  return stand ?? null;
}

const vonOpenBuch = (jetzt: { betrag: number; stichtag: string } | null, stand: KartenKonto | null) =>
  jetzt !== null && stand !== null && jetzt.betrag === stand.anfangBetrag && jetzt.stichtag === stand.anfangTag;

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

async function umsaetze(tx: Tx, kontoId: string, tage?: ReturnType<typeof and>) {
  const [summe] = await tx
    .select({ summe: sql<string>`coalesce(sum(${t.amount}), 0)`, erster: min(t.bookingDate) })
    .from(t)
    .where(and(eq(t.bankAccountId, kontoId), sql`not ${bankDuplicateConfirmedSql}`, tage));
  return { summe: Number(summe!.summe), erster: summe!.erster };
}

async function setze(tx: Tx, actor: string, quelle: Quelle, kontoId: string, stichtag: string, betrag: Cents) {
  await anfangsbestandEintragen(tx, actor, kontoId, { stichtag, betrag });
  await merkeKonto(tx, quelle, { anfangTag: stichtag, anfangBetrag: betrag });
}

export interface Bestand {
  name: string;
  /** Erster Tag des Abrufs */
  von: string;
  guthaben: Cents | null;
  /** Stand vor dem ersten Tag, wenn der Anbieter ihn je Buchung nennt */
  davor: Cents | null;
  /** Ab diesem Tag wartet noch eine Buchung, deren Betrag deshalb fehlt */
  wartetAb: string | null;
}

/** Trägt den Anfangsbestand ein oder zieht den eigenen mit dem ersten Tag zurück; gibt Meldungen zurück */
export async function pflegeAnfangsbestand(
  tx: Tx,
  actor: string,
  quelle: Quelle,
  stand: KartenKonto | null,
  kontoId: string,
  { name, von, guthaben, davor, wartetAb }: Bestand,
): Promise<string[]> {
  const jetzt = await eingetragen(tx, kontoId);
  const stichtag = addDays(von, -1);
  if (!jetzt) {
    if (await fremdes(tx, kontoId, quelle.anbieter)) return [];
    const { summe, erster } = await umsaetze(tx, kontoId);
    const betrag = davor ?? (guthaben === null || wartetAb !== null ? null : guthaben - summe);
    if (betrag === null) return [];
    const am = erster && erster < von ? addDays(erster, -1) : stichtag;
    await setze(tx, actor, quelle, kontoId, am, betrag);
    return [
      `Anfangsbestand am ${formatDate(am)}: ${formatEuro(betrag)}, errechnet aus dem Guthaben, das ${name} jetzt nennt, und den Umsätzen seitdem. Vergleiche ihn mit ${name}; ändern lässt er sich am Konto.`,
    ];
  }
  if (stichtag >= jetzt.stichtag) return [];
  if (!vonOpenBuch(jetzt, stand) || (await fremdes(tx, kontoId, quelle.anbieter))) {
    return stand?.ersterTag && von < stand.ersterTag
      ? [`Der Anfangsbestand vom ${formatDate(jetzt.stichtag)} stammt nicht aus diesem Abruf. Passe ihn am Konto an die früheren Umsätze an.`]
      : [];
  }
  // Was vor dem bisherigen Stichtag noch wartet, fehlte sonst im neuen Anfangsbestand
  if (wartetAb !== null && wartetAb <= jetzt.stichtag) return [];
  const { summe } = await umsaetze(tx, kontoId, and(gt(t.bookingDate, stichtag), lte(t.bookingDate, jetzt.stichtag)));
  await setze(tx, actor, quelle, kontoId, stichtag, jetzt.betrag - summe);
  return [`Anfangsbestand jetzt am ${formatDate(stichtag)}: ${formatEuro(jetzt.betrag - summe)}, weil der Abruf weiter zurückgeht.`];
}

/** Das Guthaben beim Anbieter bleibt dasselbe: Was umgedreht anders zählt, nimmt der eigene Anfangsbestand auf */
export async function anfangNachUmdrehen(
  tx: Tx,
  actor: string,
  quelle: Quelle,
  stand: KartenKonto | null,
  kontoId: string,
  umgedreht: Umgedreht,
): Promise<void> {
  const jetzt = await eingetragen(tx, kontoId);
  if (!jetzt || !vonOpenBuch(jetzt, stand)) return;
  const anders = umgedreht.filter((u) => u.tag > jetzt.stichtag).reduce((s, u) => s + u.bisher - u.jetzt, 0);
  if (anders !== 0) await setze(tx, actor, quelle, kontoId, jetzt.stichtag, jetzt.betrag + anders);
}
