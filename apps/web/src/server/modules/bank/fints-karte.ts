import { type FintsKonto, fintsKartenumsaetze, type FintsKartenumsaetze, kartenauszug, kartenkennung, letzteVier } from "@haben/import";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import type { BankConnectionAccount } from "../../db/schema.ts";
import { sha256Of } from "../../storage.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { accountForIban } from "./accounts.ts";
import { addDays, ersterTag } from "./abruf-beginn.ts";
import type { Abruf } from "./fints-abruf.ts";
import { kontostandMerken } from "./kontostaende.ts";
import { assertVerbunden } from "./openbuch/fints-holen.ts";
import { neuesGeldkonto } from "./sachkonto.ts";
import { storeStatement } from "./statement-import.ts";
import { withActor } from "../../db/actor.ts";

/*
 * Kreditkarten in einer Bankverbindung (FinTS und Enable Banking): Ohne IBAN erkennt OpenBuch sie an den letzten vier Ziffern.
 */

const KARTE = /^KARTE(\d{4})$/;

/** Kennung eines Bankkontos in der Datenbank, wie `kontoKennung` sie einem Konto der Bank gibt */
export const kennungSql = sql<string>`coalesce(${schema.bankAccounts.iban}, 'KARTE' || ${schema.bankAccounts.cardLast4})`;

export const istKarte = (account: Pick<BankConnectionAccount, "uid">): boolean => KARTE.test(account.uid);

/** Kennung eines Kontos der Bank in der Verbindung: die IBAN oder bei einer Karte „KARTE1234“ */
export const kontoKennung = (konto: FintsKonto, iban: (text: string) => string): string =>
  konto.iban ? iban(konto.iban) : kartenkennung(letzteVier(konto) ?? "");

/** Käufe bucht die Bank oft Tage später, OpenBuch führt sie am Tag des Kaufs: deshalb weiter zurück als beim Konto */
const NACHLAUF_TAGE = 30;

/** Karte mit diesen Endziffern; sonst die einzige ohne Ziffern, sonst eine neue mit eigenem Verrechnungskonto */
async function kontoFuerKarte(tx: Tx, kennung: string, name: string): Promise<{ konto: typeof schema.bankAccounts.$inferSelect; neu: boolean }> {
  const last4 = KARTE.exec(kennung)![1]!;
  const b = schema.bankAccounts;
  const karten = await tx.select().from(b).where(eq(b.purpose, "kreditkarte"));
  const passend = karten.find((k) => k.cardLast4 === last4);
  if (passend) return { konto: passend, neu: false };
  const ohneZiffern = karten.filter((k) => !k.cardLast4 && !k.iban && !k.excludedAt && !k.closedOn);
  if (ohneZiffern.length === 1) {
    const [konto] = await tx
      .update(b)
      .set({ cardLast4: last4 })
      .where(and(eq(b.id, ohneZiffern[0]!.id), isNull(b.cardLast4)))
      .returning();
    return { konto: konto!, neu: false };
  }
  const geldkonto = await neuesGeldkonto(
    tx,
    { purpose: "kreditkarte", bankLedgerIndex: null, cardClearingAccount: false },
    (await loadCompany(tx)).kontenrahmen,
  );
  const [konto] = await tx
    .insert(b)
    .values({ name, purpose: "kreditkarte", cardLast4: last4, ...geldkonto })
    .returning();
  return { konto: konto!, neu: true };
}

/** Konto zu einer IBAN oder Kartenkennung; fehlt es, legt OpenBuch es an und nennt seinen Namen in `neu` */
export async function bankkontoAnlegen(tx: Tx, kennung: string, name: string, neu: string[]) {
  if (KARTE.test(kennung)) {
    const karte = await kontoFuerKarte(tx, kennung, name);
    if (karte.neu) neu.push(karte.konto.name);
    return karte.konto;
  }
  const b = schema.bankAccounts;
  const [bekannt] = await tx.select({ id: b.id }).from(b).where(eq(b.iban, kennung));
  const konto = await accountForIban(tx, kennung, name);
  if (!bekannt) neu.push(konto.name);
  return konto;
}

/** Beginn des Abrufs einer Karte, nie vor dem ersten Tag des Kontos (#4626) */
export function kartenbeginn(account: BankConnectionAccount, from: string): string {
  if (!account.syncedTo) return from;
  const frueher = addDays(account.syncedTo, -NACHLAUF_TAGE);
  const beginn = frueher < from ? frueher : from;
  const erster = ersterTag(account);
  return erster && erster > beginn ? erster : beginn;
}

/** Hinweis nach dem Abruf, dass Umsätze vor dem ersten Tag des Kontos fehlen (#4626) */
export function nichtUebernommen(name: string, anzahl: number, tag: string | undefined): string[] {
  if (!tag || anzahl === 0) return [];
  return [`${name}: ${anzahl === 1 ? "1 Umsatz" : `${anzahl} Umsätze`} vor dem ${formatDate(tag)} nicht übernommen.`];
}

/** Ob das Konto frühere Umsätze hat, etwa aus einer Datei, und sein erster Tag ihnen nur folgt */
async function hatUmsatzVor(bankAccountId: string, tag: string): Promise<boolean> {
  const t = schema.bankTransactions;
  const [umsatz] = await db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.bankAccountId, bankAccountId), lt(t.bookingDate, tag)))
    .limit(1);
  return umsatz !== undefined;
}

export async function kartenAbruf(a: Abruf, konto: FintsKonto, from: string, weiter?: Parameters<typeof fintsKartenumsaetze>[4]) {
  const antwort = await fintsKartenumsaetze(a.client, konto, from, a.today, weiter);
  await assertVerbunden(a, db);
  return antwort;
}

/** Speichert die Umsätze einer Karte wie eine Datei und merkt sich den offenen Betrag */
export async function karteSpeichern(a: Abruf, index: number, daten: FintsKartenumsaetze, von: string): Promise<void> {
  const account = a.accounts[index]!;
  const nichtVor = account.syncedTo ? ersterTag(account) : von;
  const nachBuchung = nichtVor !== undefined && nichtVor !== account.fetchFrom && (await hatUmsatzVor(account.bankAccountId, nichtVor));
  const auszug = kartenauszug({ name: account.name, umsaetze: daten.umsaetze, dateFrom: von, dateTo: a.today, ...(nichtVor && { nichtVor, nachBuchung }) });
  const quelle = { filename: `FinTS-Abruf ${a.bankName} ${a.today}`, sha256: sha256Of(Buffer.from(JSON.stringify(daten), "utf8")) };
  const stored = await withActor(a.actor, async (tx) => {
    await assertVerbunden(a, tx);
    return storeStatement(tx, auszug, quelle, account.bankAccountId);
  });
  a.neu = (a.neu ?? 0) + stored.added;
  a.bezug.push({ art: "konto", kontoId: stored.accountId, kontoName: stored.accountName, von: stored.periodFrom, bis: stored.periodTo, neu: stored.added });
  if (auszug.warnings.length > 0) {
    a.hinweise.push(...auszug.warnings);
    a.unvollstaendig = true;
  }
  a.hinweise.push(...nichtUebernommen(account.name, auszug.beforeStart, nichtVor));
  if (stored.quelle) a.hinweise.push(stored.quelle);
  if (daten.saldo) {
    const { betrag, tag } = daten.saldo;
    await kontostandMerken(account.bankAccountId, { gebucht: betrag, vorgemerkt: null, kreditlinie: null, verfuegbar: null, tag });
  }
  a.accounts[index] = { ...account, ...(!account.syncedTo && { syncedFrom: von }), syncedTo: a.today };
}
