import type { DirectSuggestion, OwnAccount } from "@haben/core";
import { and, eq, ne, sql } from "drizzle-orm";
import { bankDuplicateProposalEligibleSql, bankNotPrivateMarkedSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { ueberweisungPosten } from "../../db/openbuch/zahlungen.ts";
import type { TransferCounterpart } from "./transfers.ts";

type Umsatz = { id: string; bankAccountId: string; amount: number; endToEndId?: string | null; purpose: string };

/** Referenzen, die OpenBuch selbst vergibt (sepa-datei.ts) */
const REFERENZ = /HABEN-[0-9A-F]{16}/;

const referenzVon = (tx: Umsatz) => REFERENZ.exec(tx.endToEndId ?? "")?.[0] ?? REFERENZ.exec(tx.purpose.replace(/\s+/g, ""))?.[0] ?? null;

/**
 * Umbuchung, die OpenBuch als Überweisung vorbereitet hat: Beide Seiten nennen ihre Referenz. Das Gegenkonto steht damit fest,
 * auch bevor der zweite Kontoauszug da ist.
 */
export async function eigeneUmbuchung(
  tx: Umsatz,
  accounts: readonly OwnAccount[],
): Promise<{ direct: DirectSuggestion; counterpart: TransferCounterpart | null } | null> {
  const referenz = referenzVon(tx);
  if (!referenz) return null;
  const [posten] = await db
    .select({ von: schema.sepaTransfers.bankAccountId, nach: ueberweisungPosten.nachKontoId, betrag: ueberweisungPosten.betrag })
    .from(ueberweisungPosten)
    .innerJoin(schema.sepaTransfers, eq(schema.sepaTransfers.id, ueberweisungPosten.transferId))
    .where(and(eq(ueberweisungPosten.endToEndId, referenz), eq(ueberweisungPosten.art, "eigen")));
  if (!posten || Math.abs(tx.amount) !== posten.betrag) return null;
  const [hier, dort] = tx.amount < 0 ? [posten.von, posten.nach] : [posten.nach, posten.von];
  const konto = accounts.find((a) => a.id === dort);
  if (tx.bankAccountId !== hier || !konto) return null;
  const t = schema.bankTransactions;
  const [gegen, ...weitere] = await db
    .select({ id: t.id, bookingDate: t.bookingDate, amount: t.amount, counterpartyName: t.counterpartyName })
    .from(t)
    .where(
      and(
        eq(t.bankAccountId, konto.id),
        ne(t.id, tx.id),
        eq(t.amount, -tx.amount),
        sql`(${t.endToEndId} = ${referenz} or position(${referenz} in ${t.purpose}) > 0)`,
        sql`${bankOpenAmountSql} = ${t.amount}`,
        bankDuplicateProposalEligibleSql,
        bankNotPrivateMarkedSql,
      ),
    )
    .limit(2);
  return {
    direct: { kind: "geldtransit", reasons: [`Umbuchung aus OpenBuch (${referenz})`], counterAccountId: konto.id },
    counterpart: gegen && weitere.length === 0 ? { ...gegen, kontoName: konto.name, ueberReferenz: true } : null,
  };
}
