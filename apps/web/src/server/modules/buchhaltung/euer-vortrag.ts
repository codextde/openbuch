import {
  ACCOUNTS,
  addDays,
  darlehenKonto,
  euerVortrag,
  geldkonto,
  gewinnermittlungImJahr,
  type Kontenrahmen,
  type KontoSaldo,
  type SaldenZeile,
  wirtschaftsjahrZu,
} from "@haben/core";
import { and, asc, eq, gte, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { bankDuplicateConfirmedSql } from "../../db/bank-open.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { importGilt } from "../../db/openbuch/bankabgleich.ts";
import { ladeKontoUebersetzung, loadOwnAccountParents } from "../eigene-konten/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { accountName } from "./journal.ts";
import { type Kontenblatt, kontenblatt, type LedgerRange, saldenliste } from "./ledger.ts";

/*
 * Saldenliste und Kontenblatt mit Vortrag auch bei der EÜR (packages/core/src/openbuch/euer-vortrag.ts). Gerechnet für die Anzeige;
 * Meldungen und Abschlüsse lesen weiter saldenliste() ohne ihn. Bei Bilanzierung bleibt alles, wie es ist.
 */

const e = schema.journalEntries;
const l = schema.journalLines;

interface Anfang extends KontoSaldo {
  /** Tag, ab dem der Bestand zählt */
  ab: string;
}

/**
 * Konten im Kontenrahmen `kr`, die eine Buchung gegen 9000 schon eröffnet hat, etwa aus einem übernommenen Journal: Der gerechnete
 * Bestand stünde sonst doppelt da. Nach einem Wechsel steht die Buchung im anderen Kontenrahmen (9000 heißt in beiden so).
 */
async function gebuchteEroeffnungen(kr: Kontenrahmen, q: Db | Tx): Promise<Set<string>> {
  const rows = await q
    .selectDistinct({ kontenrahmen: e.kontenrahmen, account: l.account })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(
      and(
        isNull(e.reversesId),
        sql`not exists (select 1 from ${e} s where s.reverses_id = ${e.id})`,
        sql`exists (select 1 from ${l} v where v.entry_id = ${e.id} and v.account = ${ACCOUNTS[kr].saldenvortrag})`,
      ),
    );
  const uebersetze = await uebersetzungen(kr, q);
  return new Set(rows.flatMap((r) => uebersetze[r.kontenrahmen](r.account) ?? []));
}

const uebersetzungen = async (kr: Kontenrahmen, q: Db | Tx) => ({
  SKR03: await ladeKontoUebersetzung("SKR03", kr, q),
  SKR04: await ladeKontoUebersetzung("SKR04", kr, q),
});

/**
 * Stand der Bankkonten, bevor OpenBuch ihren ersten Umsatz kennt: der Anfangsbestand von Hand oder aus dem Umzug bzw. der
 * Anfangssaldo des ersten Kontoauszugs, je nachdem, was früher liegt. Umsätze davor stecken schon darin und gehen wieder ab.
 */
async function bankAnfaenge(kr: Kontenrahmen, q: Db | Tx): Promise<Anfang[]> {
  const a = schema.bankAccounts;
  const o = schema.bankOpeningBalances;
  const i = schema.bankImports;
  const t = schema.bankTransactions;
  const konten = await q
    .select({ id: a.id, ledgerIndex: a.ledgerIndex, bankLedgerIndex: a.bankLedgerIndex, cardClearingAccount: a.cardClearingAccount })
    .from(a)
    .where(and(isNull(a.excludedAt), ne(a.purpose, "privat")));
  const vonHand = await q
    .selectDistinctOn([o.bankAccountId], { id: o.bankAccountId, betrag: o.amount, stichtag: o.cutoff })
    .from(o)
    .orderBy(o.bankAccountId, sql`${o.createdAt} desc`);
  const auszuege = await q
    .selectDistinctOn([i.bankAccountId], { id: i.bankAccountId, betrag: i.openingBalance, von: i.periodFrom })
    .from(i)
    .where(and(isNotNull(i.periodFrom), isNotNull(i.openingBalance), importGilt))
    .orderBy(i.bankAccountId, asc(i.periodFrom), asc(i.createdAt));
  const result: Anfang[] = [];
  for (const konto of konten) {
    const hand = vonHand.find((h) => h.id === konto.id);
    const auszug = auszuege.find((x) => x.id === konto.id);
    const staende = [
      ...(hand ? [{ ab: addDays(hand.stichtag, 1), betrag: hand.betrag }] : []),
      ...(auszug?.von && auszug.betrag !== null ? [{ ab: auszug.von, betrag: auszug.betrag }] : []),
    ].sort((x, y) => x.ab.localeCompare(y.ab));
    const stand = staende[0];
    if (!stand) continue;
    const [davor] = await q
      .select({ summe: sql<string>`coalesce(sum(${t.amount}), 0)`, erster: sql<string | null>`min(${t.bookingDate})::text` })
      .from(t)
      .where(and(eq(t.bankAccountId, konto.id), lt(t.bookingDate, stand.ab), sql`not ${bankDuplicateConfirmedSql}`));
    result.push({ account: geldkonto(kr, konto), saldo: stand.betrag - Number(davor!.summe), ab: davor!.erster ?? stand.ab });
  }
  return result;
}

/** Restschuld übernommener Darlehen am Stichtag der Übernahme; die EÜR bucht sie nicht (bank/darlehen.ts) */
async function darlehenAnfaenge(kr: Kontenrahmen, q: Db | Tx): Promise<Anfang[]> {
  const loans = await q
    .select({ geber: schema.loans.lender, laufzeit: schema.loans.term, betrag: schema.loans.openingBalance, stichtag: schema.loans.openingDate })
    .from(schema.loans);
  return loans.flatMap(({ betrag, stichtag, ...darlehen }) =>
    stichtag && betrag !== 0 ? [{ account: darlehenKonto(darlehen, kr), saldo: -betrag, ab: addDays(stichtag, 1) }] : [],
  );
}

/** Die Bestände der Vorjahre im Kontenrahmen `kr`; Konten des anderen Rahmens auf ihrem Gegenstück, ohne eines fehlen sie */
async function vorjahre(kr: Kontenrahmen, beginn: string, q: Db | Tx): Promise<KontoSaldo[]> {
  const rows = await q
    .select({ kontenrahmen: e.kontenrahmen, account: l.account, saldo: sql<string>`sum(${l.debit} - ${l.credit})` })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(lt(e.date, beginn))
    .groupBy(e.kontenrahmen, l.account);
  const uebersetze = await uebersetzungen(kr, q);
  return rows.flatMap((r) => {
    const account = uebersetze[r.kontenrahmen](r.account);
    return account === null ? [] : [{ account, saldo: Number(r.saldo) }];
  });
}

/** Der Kontenrahmen, in dem das Jahr gebucht ist; ohne Buchung der eingestellte */
export async function kontenrahmenDesJahres({ from, to }: LedgerRange, eingestellt: Kontenrahmen, q: Db | Tx = db): Promise<Kontenrahmen> {
  const [gebucht] = await q
    .select({ kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(gte(e.date, from), lt(e.date, to)))
    .limit(1);
  return gebucht?.kontenrahmen ?? eingestellt;
}

/** Vortrag je Konto zum Beginn des Wirtschaftsjahres, mit Anfangsbeständen bis zum Ende des Zeitraums; null bei Bilanzierung */
export async function ladeEuerVortrag({ from, to }: LedgerRange, q: Db | Tx = db): Promise<{ kontenrahmen: Kontenrahmen; salden: Map<string, number> } | null> {
  const company = await loadCompany(q);
  const wj = wirtschaftsjahrZu(from, wirtschaftsjahrEinstellung(company));
  if (gewinnermittlungImJahr(company, wj.jahr) === "bilanz") return null;
  const kr = await kontenrahmenDesJahres({ from: wj.von, to: addDays(wj.bis, 1) }, company.kontenrahmen, q);
  const eroeffnet = await gebuchteEroeffnungen(kr, q);
  const anfaenge = [...(await bankAnfaenge(kr, q)), ...(await darlehenAnfaenge(kr, q))].filter((a) => a.ab < to && !eroeffnet.has(a.account));
  return { kontenrahmen: kr, salden: euerVortrag(kr, await vorjahre(kr, wj.von, q), anfaenge, await loadOwnAccountParents(kr, q)) };
}

/** Wie saldenliste(), bei der EÜR mit dem gerechneten Vortrag in Eröffnung und Saldo */
export async function saldenlisteMitVortrag(range: LedgerRange, q: Db | Tx = db): Promise<SaldenZeile[]> {
  const rows = await saldenliste(range, {}, q);
  const vortrag = await ladeEuerVortrag(range, q);
  if (!vortrag) return rows;
  const offen = new Map(vortrag.salden);
  const mitVortrag = rows.map((r) => {
    const betrag = r.kontenrahmen === vortrag.kontenrahmen ? (offen.get(r.account) ?? 0) : 0;
    offen.delete(r.account);
    return { ...r, eroeffnung: r.eroeffnung + betrag, vortrag: r.vortrag + betrag, saldo: r.saldo + betrag };
  });
  const ohneBewegung = [...offen].map(([account, betrag]) => ({
    kontenrahmen: vortrag.kontenrahmen,
    account,
    name: accountName(vortrag.kontenrahmen, account),
    eroeffnung: betrag,
    vortrag: betrag,
    soll: 0,
    haben: 0,
    sollJahr: 0,
    habenJahr: 0,
    saldo: betrag,
  }));
  return [...mitVortrag, ...ohneBewegung].sort((a, b) => a.account.localeCompare(b.account));
}

/** Wie kontenblatt(), bei der EÜR mit dem gerechneten Vortrag in Eröffnung und laufendem Saldo */
export async function kontenblattMitVortrag(account: string, range: LedgerRange): Promise<Kontenblatt> {
  const blatt = await kontenblatt(account, range);
  const vortrag = await ladeEuerVortrag(range);
  const betrag = vortrag?.salden.get(account) ?? 0;
  if (!vortrag || betrag === 0 || (blatt.kontenrahmen ?? vortrag.kontenrahmen) !== vortrag.kontenrahmen) return blatt;
  return {
    ...blatt,
    kontenrahmen: vortrag.kontenrahmen,
    name: blatt.name || accountName(vortrag.kontenrahmen, account),
    eroeffnung: blatt.eroeffnung + betrag,
    zeilen: blatt.zeilen.map((z) => ({ ...z, saldo: z.saldo + betrag })),
    saldo: blatt.saldo + betrag,
  };
}
