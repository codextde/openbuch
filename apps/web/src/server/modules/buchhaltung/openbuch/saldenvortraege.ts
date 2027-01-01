import {
  addDays,
  bilanzVortrag,
  type Cents,
  gewinnermittlungImJahr,
  type Kontenrahmen,
  type KontoSaldo,
  vorjahreImNeuenRahmen,
  wirtschaftsjahrZu,
} from "@haben/core";
import { and, desc, eq, gte, lt, lte, ne, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../../db/index.ts";
import { kontenrahmenVortraege } from "../../../db/openbuch/kontenrahmen.ts";
import { UserError } from "../../../errors.ts";
import { ladeKontoUebersetzung } from "../../eigene-konten/index.ts";
import { type Company, loadCompany, wirtschaftsjahrDerFirma, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { bilanzBeginn, type LedgerRange } from "../ledger-zeitraum.ts";

/*
 * Kontenrahmen je Wirtschaftsjahr und Vorträge der Bilanz über einen Wechsel hinweg. Ein Jahr hat genau einen Kontenrahmen (post);
 * die gebuchten Jahre bleiben in ihrem, das neue Jahr beginnt mit denselben Beständen auf den Konten des neuen.
 */

const e = schema.journalEntries;
const l = schema.journalLines;

/** Der Kontenrahmen, in dem das Jahr gebucht ist; ohne Buchung der eingestellte */
export async function kontenrahmenDesJahres({ from, to }: LedgerRange, eingestellt: Kontenrahmen, q: Db | Tx = db): Promise<Kontenrahmen> {
  const [gebucht] = await q
    .select({ kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(gte(e.date, from), lt(e.date, to)))
    .limit(1);
  return gebucht?.kontenrahmen ?? eingestellt;
}

/** Firmendaten mit dem Kontenrahmen, in dem das Wirtschaftsjahr gebucht ist: für Abschluss, Erklärungen und Auswertungen eines Jahres */
export async function firmaImJahr(year: number, q: Db | Tx = db): Promise<Company> {
  const company = await loadCompany(q);
  const { von, bis } = wirtschaftsjahrDerFirma(company, year);
  return { ...company, kontenrahmen: await kontenrahmenDesJahres({ from: von, to: addDays(bis, 1) }, company.kontenrahmen, q) };
}

/**
 * Neues Konto eines Bestandskontos nach dem Wechsel: wie bei diesem Wechsel festgehalten, sonst das Konto gleicher Rolle; null =
 * keines. Es zählt der letzte Wechsel bis zum Tag `bis` (und ab `seit`): Wer hin, zurück und wieder hin wechselt, kann ein Konto
 * jedes Mal anders zuordnen, und die Jahre davor bleiben bei ihrer Zuordnung.
 */
export async function ladeVortragszuordnung(
  von: Kontenrahmen,
  nach: Kontenrahmen,
  { bis, seit }: { bis: string; seit?: string },
  q: Db | Tx = db,
): Promise<(konto: string) => string | null> {
  if (von === nach) return (konto) => konto;
  const v = kontenrahmenVortraege;
  const wechsel = q
    .select({ ab: sql`max(${v.ab})` })
    .from(v)
    .where(and(eq(v.von, von), lte(v.ab, bis), seit ? gte(v.ab, seit) : undefined));
  const festgehalten = await q
    .select({ konto: v.konto, neu: v.neuesKonto })
    .from(v)
    .where(and(eq(v.von, von), eq(v.ab, wechsel)));
  const zuordnung = new Map(festgehalten.map(({ konto, neu }) => [konto, neu]));
  const uebersetze = await ladeKontoUebersetzung(von, nach, q);
  return (konto) => zuordnung.get(konto) ?? uebersetze(konto);
}

/** Salden aller Jahre vor `start` im Kontenrahmen `kr`; Jahre davor in einem anderen stehen auf ihren neuen Konten */
async function vorjahre(q: Db | Tx, company: Company, start: string, kr: Kontenrahmen): Promise<KontoSaldo[]> {
  const beginn = bilanzBeginn(company);
  const davor = and(lt(e.date, start), beginn ? gte(e.date, beginn) : undefined);
  const [frueher] = await q
    .select({ date: e.date, kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(davor, ne(e.kontenrahmen, kr)))
    .orderBy(desc(e.date))
    .limit(1);
  const ab = frueher && addDays(wirtschaftsjahrZu(frueher.date, wirtschaftsjahrEinstellung(company)).bis, 1);
  const rows = await q
    .select({ account: l.account, saldo: sql<string>`sum(${l.debit} - ${l.credit})` })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(and(davor, eq(e.kontenrahmen, kr), ab ? gte(e.date, ab) : undefined))
    .groupBy(l.account);
  const eigene = rows.map((r) => ({ account: r.account, saldo: Number(r.saldo) }));
  if (!frueher || !ab) return eigene;
  const { salden, ohne } = vorjahreImNeuenRahmen(
    company.rechtsform,
    frueher.kontenrahmen,
    kr,
    await vorjahre(q, company, ab, frueher.kontenrahmen),
    await ladeVortragszuordnung(frueher.kontenrahmen, kr, { bis: start, seit: ab }, q),
  );
  if (ohne.length > 0) throw new UserError(`Für den Bestand auf Konto ${ohne.join(", ")} (${frueher.kontenrahmen}) fehlt das Konto im ${kr}.`);
  return [...salden, ...eigene];
}

/** Ob das Jahr ab `start` das erste nach einem Wechsel des Kontenrahmens ist: Die letzte Buchung davor steht im anderen */
export async function erstesJahrNachWechsel(start: string, kr: Kontenrahmen, q: Db | Tx = db): Promise<boolean> {
  const [letzte] = await q.select({ kontenrahmen: e.kontenrahmen }).from(e).where(lt(e.date, start)).orderBy(desc(e.date)).limit(1);
  return letzte !== undefined && letzte.kontenrahmen !== kr;
}

/**
 * Saldenvorträge aus allen Vorjahren zum Beginn eines Wirtschaftsjahres, nur bei Bilanzierung: Bestandskonten laufen weiter und das
 * Ergebnis steht im Eigenkapital (bilanzVortrag in @haben/core). Im Einzelunternehmen mit EÜR beginnt jedes Jahr bei null.
 */
export async function saldenvortraege(start: string, q: Db | Tx = db): Promise<{ kontenrahmen: Kontenrahmen; balances: Map<string, Cents> }> {
  const company = await loadCompany(q);
  const wj = wirtschaftsjahrZu(start, wirtschaftsjahrEinstellung(company));
  if (gewinnermittlungImJahr(company, wj.jahr) !== "bilanz") return { kontenrahmen: company.kontenrahmen, balances: new Map() };
  const kontenrahmen = await kontenrahmenDesJahres({ from: wj.von, to: addDays(wj.bis, 1) }, company.kontenrahmen, q);
  return { kontenrahmen, balances: bilanzVortrag(company.rechtsform, kontenrahmen, await vorjahre(q, company, start, kontenrahmen)) };
}
