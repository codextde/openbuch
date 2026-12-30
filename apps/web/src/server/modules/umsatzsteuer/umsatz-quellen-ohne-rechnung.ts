import { bareinnahmeAnteil, istNichtSteuerbareDirekteinnahme, istOss, istSphaerenEinnahme, kategorieAnteil, kategorieArt, section4Note } from "@haben/core";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { ossBareinnahmen, ossEinnahmen } from "../../db/openbuch/oss.ts";
import type { RevenueSource } from "./vat-figures.ts";

/**
 * Direkt gebuchte Erlöse am Zahlungstag; steuerfreie Erlöse nach § 4 (USt 1 E 2026, Zeile 23) und solche mit der Steuer des
 * Ziellands am Leistungstag.
 * Die Gegenzeile einer aufgehobenen Zuordnung wirkt mit umgekehrtem Vorzeichen am Tag der Aufhebung (#782).
 */
export async function direktKategorieQuellen(q: Db | Tx, start: string, end: string): Promise<RevenueSource[]> {
  const revenue: RevenueSource[] = [];
  const direkterLeistungstag = sql<string | null>`case when ${schema.allocations.reversesId} is null then ${schema.allocations.serviceDate} end`;
  const direktTag = sql<string>`coalesce(${direkterLeistungstag}, ${ossEinnahmen.leistungstag}, ${schema.allocations.date}, ${schema.bankTransactions.bookingDate})`;
  const rows = await q
    .select({
      date: direktTag,
      transactionId: schema.allocations.transactionId,
      amount: schema.allocations.amount,
      category: schema.allocations.category,
      taxRate: schema.allocations.taxRate,
      taxExemption: schema.allocations.taxExemption,
      counterparty: schema.bankTransactions.counterpartyName,
    })
    .from(schema.allocations)
    .innerJoin(schema.bankTransactions, eq(schema.bankTransactions.id, schema.allocations.transactionId))
    .leftJoin(ossEinnahmen, eq(ossEinnahmen.allocationId, schema.allocations.id))
    .where(and(eq(schema.allocations.kind, "kategorie"), gte(direktTag, start), lt(direktTag, end)));
  for (const r of rows) {
    // Nicht steuerbare Einnahme (#1131): kein Umsatz, keine Kennzahl (UStAE 1.3 Abs. 1)
    if (!r.category || r.taxRate === null || kategorieArt(r.category) !== "einnahme" || istNichtSteuerbareDirekteinnahme(r.category)) continue;
    const { base, tax } = kategorieAnteil({ kategorie: r.category, steuersatz: r.taxRate }, r.amount);
    revenue.push({
      type: "direkt",
      date: r.date,
      invoiceId: "",
      transactionId: r.transactionId,
      number: "Direkt gebucht",
      customer: r.counterparty,
      treatment: istOss(r.category)
        ? r.category
        : r.category === "steuerfrei"
          ? "steuerfrei"
          : r.taxRate === 0 && r.category !== "nullsatz"
            ? "kleinunternehmer"
            : "regulaer",
      ...(r.taxExemption && {
        exemptionProvision: r.taxExemption.provision,
        ancillary: r.taxExemption.ancillary,
        exemptionReason: section4Note(r.taxExemption.provision) ?? undefined,
      }),
      rate: r.taxRate,
      base,
      tax,
    });
  }
  return revenue;
}

/**
 * Bareinnahmen ohne Rechnung im Kassenbuch (#276): am Tag der Bareinnahme, bei Ist wie bei Soll
 * (packages/core/src/bareinnahme.ts), mit der Steuer des Ziellands am Leistungstag; der Storno mit umgekehrtem Vorzeichen an seinem Tag
 */
export async function bareinnahmeQuellen(q: Db | Tx, start: string, end: string): Promise<RevenueSource[]> {
  const revenue: RevenueSource[] = [];
  const tag = sql<string>`coalesce(${ossBareinnahmen.leistungstag}, ${schema.cashEntries.date})`;
  const rows = await q
    .select({
      id: schema.cashEntries.id,
      date: tag,
      amount: schema.cashEntries.amount,
      text: schema.cashEntries.text,
      treatment: schema.cashEntries.taxTreatment,
      rate: schema.cashEntries.taxRate,
    })
    .from(schema.cashEntries)
    .leftJoin(ossBareinnahmen, eq(ossBareinnahmen.cashEntryId, schema.cashEntries.id))
    .where(and(eq(schema.cashEntries.kind, "einnahme"), gte(tag, start), lt(tag, end)));
  for (const r of rows) {
    // Spende und Zuschuss (#3769) sind kein Umsatz, wie in direktKategorieQuellen
    if (!r.treatment || r.rate === null || istSphaerenEinnahme(r.treatment)) continue;
    const { base, tax } = bareinnahmeAnteil({ behandlung: r.treatment, steuersatz: r.rate }, r.amount);
    revenue.push({
      type: "kasse",
      date: r.date,
      invoiceId: "",
      cashEntryId: r.id,
      number: "Bareinnahme",
      customer: r.text,
      treatment: r.treatment,
      rate: r.rate,
      base,
      tax,
    });
  }
  return revenue;
}
