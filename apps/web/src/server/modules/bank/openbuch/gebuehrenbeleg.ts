import { type Cents, documentOpen } from "@haben/core";
import { and, asc, eq, sql } from "drizzle-orm";
import { bankDuplicateProposalEligibleSql, bankOpenAmountSql } from "../../../db/bank-open.ts";
import { db, type Db, schema, type Tx } from "../../../db/index.ts";
import { lockTransactions } from "../payment-booking.ts";
import { allocateFeesIn } from "../sammelzuordnung.ts";

/*
 * Rechnung des Zahlungsdienstleisters über die Gebühren eines Monats: OpenBuch schlägt sie an jeder offenen Gebühr vor, füllt sie
 * mit der Summe des Monats vor und ordnet beim Buchen alle Gebühren des Monats zu. Die Steuer läuft so einmal über den Beleg.
 */

/**
 * Dienstleister, die ihre Gebühren aus Irland ohne Umsatzsteuer berechnen: Die Steuer schuldet der Händler (§ 13b Abs. 1 und 5
 * UStG), Etsy nur mit hinterlegter USt-IdNr. Bei den übrigen sagt es erst ihre Rechnung; PayPal berechnet keine Steuer.
 */
const OHNE_STEUER_AUS_DER_EU = new Set(["stripe", "shopify", "etsy"]);

export interface OffeneGebuehren {
  /** „05/2026“ */
  monat: string;
  letzterTag: string;
  /** Gebühren abzüglich Gutschriften, negativ */
  summe: Cents;
  zeilen: string[];
  steuer: "eu" | null;
}

/** Offene Gebühren im Monat dieses Umsatzes, wenn er selbst eine ist */
export async function offeneGebuehren(transactionId: string, q: Db | Tx = db): Promise<OffeneGebuehren | null> {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const [gewaehlt] = await q
    .select({
      konto: t.bankAccountId,
      provider: a.provider,
      monat: sql<string>`to_char(${t.bookingDate}, 'YYYY-MM')`,
      letzterTag: sql<string>`(date_trunc('month', ${t.bookingDate}) + interval '1 month - 1 day')::date::text`,
    })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(
      and(eq(t.id, transactionId), eq(a.purpose, "zahlungsdienstleister"), sql`${t.amount} < 0 and ${t.purpose} like 'Gebühr%' and ${bankOpenAmountSql} <> 0`),
    );
  if (!gewaehlt) return null;
  const zeilen = await q
    .select({ id: t.id, open: bankOpenAmountSql.mapWith(Number) })
    .from(t)
    .where(
      and(
        eq(t.bankAccountId, gewaehlt.konto),
        sql`to_char(${t.bookingDate}, 'YYYY-MM') = ${gewaehlt.monat}`,
        sql`${t.purpose} like 'Gebühr%' and ${bankOpenAmountSql} <> 0`,
        bankDuplicateProposalEligibleSql,
      ),
    )
    .orderBy(asc(t.id));
  const summe = zeilen.reduce((s, z) => s + z.open, 0);
  if (summe >= 0) return null;
  const [jahr, monat] = gewaehlt.monat.split("-");
  const steuer = OHNE_STEUER_AUS_DER_EU.has(gewaehlt.provider ?? "") ? "eu" : null;
  return { monat: `${monat}/${jahr}`, letzterTag: gewaehlt.letzterTag, summe, zeilen: zeilen.map((z) => z.id), steuer };
}

/**
 * Bucht den Beleg und ordnet ihm alle offenen Gebühren des Monats zu, wenn sie zusammen genau seinen Betrag ergeben. false: Der
 * Umsatz ist keine Gebühr oder die Summe eine andere; gebucht ist dann nichts.
 */
export async function bucheGebuehrenbelegIn(
  tx: Tx,
  { documentId, transactionId }: { documentId: string; transactionId: string },
  buchen: () => Promise<void>,
): Promise<boolean> {
  const vorher = await offeneGebuehren(transactionId, tx);
  if (!vorher) return false;
  // Erst die Umsätze, dann der Beleg, wie bei jeder Zuordnung; unter den Sperren gilt der neue Stand
  await lockTransactions(tx, vorher.zeilen);
  const d = schema.documents;
  const [doc] = await tx.select({ gross: d.gross, payment: d.payment, currency: d.currency }).from(d).where(eq(d.id, documentId)).for("update");
  const gebuehren = await offeneGebuehren(transactionId, tx);
  if (doc?.payment !== "bank" || doc.currency !== "EUR" || gebuehren?.summe !== documentOpen(doc.gross, 0)) return false;
  await buchen();
  await allocateFeesIn(tx, { documentId, transactionId });
  return true;
}
