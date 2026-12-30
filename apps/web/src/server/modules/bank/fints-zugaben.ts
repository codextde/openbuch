import { addDays } from "@haben/core";
import { type FintsKonto, type FintsKontoauszug, fintsAuszuegeMoeglich, fintsKontoauszuege, fintsKontostand } from "@haben/import";
import { and, eq, gte, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { auszugabrufe } from "../../db/openbuch/bankzugang.ts";
import type { BankConnectionAccount } from "../../db/schema.ts";
import { fehlertext } from "../../fehlertext.ts";
import { sha256Of } from "../../storage.ts";
import type { Abruf } from "./fints-abruf.ts";
import { type FintsSchritt, mitTan } from "./fints-vorgang.ts";
import { auszugAnlegen } from "./kontoauszug.ts";
import { kontostandMerken } from "./kontostaende.ts";
import { assertVerbunden } from "./openbuch/fints-holen.ts";

/*
 * Was ein Abruf über FinTS nach den Umsätzen eines Kontos noch holt: den verfügbaren Betrag und, wenn eingeschaltet, einmal im
 * Monat die Kontoauszüge als PDF. Beides ist Zugabe: Scheitert es, sind die Umsätze trotzdem da.
 */

const monatsanfang = (tag: string) => `${tag.slice(0, 7)}-01`;

export async function zugabenHolen(a: Abruf, konto: FintsKonto, account: BankConnectionAccount, dann: () => Promise<FintsSchritt>): Promise<FintsSchritt> {
  if (!a.tanGebraucht) {
    const stand = await fintsKontostand(a.client, konto);
    if (stand) await kontostandMerken(account.bankAccountId, stand);
  }
  return (await auszuegeFaellig(a, konto, account)) ? auszuegeHolen(a, konto, account, dann) : dann();
}

/** Bietet die Bank Auszüge an, merkt OpenBuch sich das Konto. Geholt werden sie, wenn der letzte volle Monat fehlt, je Tag höchstens einmal */
async function auszuegeFaellig(a: Abruf, konto: FintsKonto, { bankAccountId }: BankConnectionAccount): Promise<boolean> {
  if (!fintsAuszuegeMoeglich(a.client, konto)) return false;
  await withActor(a.actor, (tx) => tx.insert(auszugabrufe).values({ bankAccountId }).onConflictDoNothing());
  const [stand] = await db.select().from(auszugabrufe).where(eq(auszugabrufe.bankAccountId, bankAccountId));
  if (!stand?.aktiv || stand.versuchAm === a.today) return false;
  const s = schema.bankStatements;
  const c = schema.bankStatementCancellations;
  const [da] = await db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        eq(s.bankAccountId, bankAccountId),
        gte(s.periodTo, addDays(monatsanfang(a.today), -1)),
        sql`not exists (select 1 from ${c} where ${c.statementId} = ${s.id})`,
      ),
    )
    .limit(1);
  return !da;
}

async function versuchMerken(a: Abruf, bankAccountId: string, meldung: string): Promise<void> {
  const werte = { versuchAm: a.today, meldung: meldung.slice(0, 500) };
  await withActor(a.actor, (tx) => tx.update(auszugabrufe).set(werte).where(eq(auszugabrufe.bankAccountId, bankAccountId)));
}

async function auszuegeHolen(a: Abruf, konto: FintsKonto, account: BankConnectionAccount, dann: () => Promise<FintsSchritt>): Promise<FintsSchritt> {
  const ohne = async (grund: string) => {
    await versuchMerken(a, account.bankAccountId, grund);
    a.hinweise.push(`${account.name}: Kontoauszüge nicht geholt. ${grund}`);
    return dann();
  };
  const antwort = await fintsKontoauszuege(a.client, konto).catch((error: unknown) => fehlertext(error));
  await assertVerbunden(a, db);
  if (typeof antwort === "string") return ohne(antwort);
  if (antwort.art === "tan" && !a.interaktiv) return ohne("Die Bank verlangt dafür eine TAN; rufe das Konto einmal selbst ab.");
  return mitTan(a.actor, antwort, {
    verbindungId: a.id,
    weiter: (w) => fintsKontoauszuege(a.client, konto, w),
    fertig: async (auszuege) => {
      await assertVerbunden(a, db);
      const neu = await auszuegeSpeichern(a, account, auszuege);
      await versuchMerken(a, account.bankAccountId, neu > 0 ? "" : "Die Bank hat keinen neuen Kontoauszug bereitgestellt.");
      if (neu > 0) a.hinweise.push(`${account.name}: ${neu === 1 ? "ein neuer Kontoauszug" : `${neu} neue Kontoauszüge`} als Entwurf abgelegt.`);
      return dann();
    },
    abgelehnt: ohne,
    ausfall: (error) => ohne(fehlertext(error)),
  });
}

/** Legt jeden Auszug, den OpenBuch noch nicht hat, als Entwurf ab: Salden und Umsätze ordnet die Person zu */
async function auszuegeSpeichern(a: Abruf, account: BankConnectionAccount, auszuege: readonly FintsKontoauszug[]): Promise<number> {
  const s = schema.bankStatements;
  // let: zählt nur, was neu dazukommt
  let neu = 0;
  for (const { bytes, nummer, ...zeitraum } of auszuege) {
    const [bekannt] = await db
      .select({ id: s.id })
      .from(s)
      .where(eq(s.sha256, sha256Of(bytes)))
      .limit(1);
    if (bekannt) continue;
    const bis = zeitraum.bis && zeitraum.bis <= a.today ? zeitraum.bis : a.today;
    const von = zeitraum.von && zeitraum.von <= bis ? zeitraum.von : monatsanfang(bis);
    const datei = { bytes, filename: `Kontoauszug ${account.name} ${nummer ? nummer.replace("/", "-") : bis}.pdf` };
    const angaben = { periodFrom: von, periodTo: bis, number: nummer, openingBalance: null, closingBalance: null, transactionIds: [] };
    await auszugAnlegen(a.actor, { bankAccountId: account.bankAccountId, ...angaben }, datei);
    neu++;
  }
  return neu;
}
