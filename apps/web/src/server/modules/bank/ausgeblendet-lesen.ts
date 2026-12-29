import { and, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { bankAccountIncludedSql, bankAusgeblendetSql } from "../../db/bank-open.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { umsatzAusgeblendet } from "../../db/openbuch/bankabgleich.ts";

/*
 * Leseseite der ausgeblendeten Umsätze. Ausgeblendet ist ein Umsatz von Hand mit Grund oder, weil er vor „Buchhaltung ab“
 * seines Kontos liegt (bankAusgeblendetSql). Beides nimmt ihn nur aus den offenen; gebucht oder gelöscht wird nichts.
 */

const t = schema.bankTransactions;
const h = umsatzAusgeblendet;

export const VOR_BEGINN = "Vor Beginn der Buchhaltung";

/** Grund am ausgeblendeten Umsatz, null an jedem anderen; für Abfragen auf `bank_transactions` */
export const ausblendgrundSql = sql<string | null>`case when ${bankAusgeblendetSql} then coalesce(
  (select a.grund from openbuch_umsatz_ausgeblendet a where a.transaction_id = ${t}.id order by a.lfd desc limit 1), ${VOR_BEGINN}) end`;

/** Zahl und Summe der ausgeblendeten Umsätze der gezeigten Konten, damit sie nicht aus dem Blick geraten */
export async function ausgeblendetSumme(accountIds: readonly string[]): Promise<{ anzahl: number; summe: number }> {
  if (accountIds.length === 0) return { anzahl: 0, summe: 0 };
  const [zeile] = await db
    .select({ anzahl: sql<number>`count(*)::int`, summe: sql<string>`coalesce(sum(${t.amount}), 0)` })
    .from(t)
    .where(and(inArray(t.bankAccountId, [...accountIds]), bankAusgeblendetSql));
  return { anzahl: zeile?.anzahl ?? 0, summe: Number(zeile?.summe ?? 0) };
}

/** Warum, wann und von wem ein Umsatz ausgeblendet ist; null, wenn er es nicht ist */
export async function ausblendStand(transactionId: string): Promise<{ grund: string; am: Date | null } | null> {
  const [zeile] = await db.select({ grund: ausblendgrundSql }).from(t).where(eq(t.id, transactionId));
  if (!zeile?.grund) return null;
  const [letzte] = await db.select({ am: h.createdAt }).from(h).where(eq(h.transactionId, transactionId)).orderBy(sql`${h.lfd} desc`).limit(1);
  return { grund: zeile.grund, am: letzte?.am ?? null };
}

export interface AusgeblendeteGruppe {
  grund: string;
  anzahl: number;
  summe: number;
}

/**
 * Von Hand ausgeblendete Umsätze der Geschäftskonten je Grund, die größte Gruppe zuerst. Jeder Umsatz dort ist ein
 * Geschäftsvorfall (§ 146 Abs. 1 AO); die Vorprüfung nennt sie, damit keiner unbemerkt fehlt. Umsätze vor „Buchhaltung ab“
 * gehören in die frühere Buchhaltung und fehlen hier.
 */
export async function ausgeblendeteUmsaetze(von: string, bis: string, q: Db | Tx = db): Promise<AusgeblendeteGruppe[]> {
  const grund = ausblendgrundSql;
  const zeilen = await q
    .select({ grund, anzahl: sql<number>`count(*)::int`, summe: sql<string>`sum(${t.amount})` })
    .from(t)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.bankAccountId))
    .where(
      and(
        gte(t.bookingDate, von),
        lte(t.bookingDate, bis),
        ne(schema.bankAccounts.purpose, "privat"),
        bankAccountIncludedSql("bank_transactions.bank_account_id"),
        bankAusgeblendetSql,
        sql`exists (select 1 from openbuch_umsatz_ausgeblendet a where a.transaction_id = ${t.id})`,
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`, sql`1`);
  return zeilen.map((z) => ({ grund: z.grund ?? "", anzahl: z.anzahl, summe: Number(z.summe) }));
}
