import { type BasisPoints, bareinnahmeAnteil, type Cents, istOss, kategorieAnteil, type OssBehandlung } from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { ossBareinnahmen, ossEinnahmen } from "../../db/openbuch/oss.ts";

/** Verkauf ohne Rechnung mit der Steuer des Ziellands: direkt gebuchte Zahlung vom Marktplatz oder Shop oder Bareinnahme */
export interface OssEinnahme {
  quelle: "bank" | "kasse";
  /** Zuordnung oder Zeile im Kassenbuch */
  id: string;
  /** Umsatz am Bankkonto; null in der Kasse */
  transactionId: string | null;
  behandlung: OssBehandlung;
  land: string;
  satz: BasisPoints;
  /** Tag der Leistung */
  tag: string;
  /** Tag der Zahlung */
  datum: string;
  kunde: string;
  netto: Cents;
  steuer: Cents;
}

/** Eine aufgehobene Zuordnung und eine stornierte Kassenzeile zählen nicht mehr */
export async function ossEinnahmenOhneRechnung(q: Db | Tx = db): Promise<OssEinnahme[]> {
  const a = schema.allocations;
  const b = schema.bankTransactions;
  const c = schema.cashEntries;
  const bank = await q
    .select({
      id: a.id,
      transactionId: b.id,
      amount: a.amount,
      kategorie: a.category,
      satz: a.taxRate,
      datum: sql<string>`coalesce(${a.date}, ${b.bookingDate})::text`,
      kunde: b.counterpartyName,
      land: ossEinnahmen.land,
      tag: ossEinnahmen.leistungstag,
    })
    .from(ossEinnahmen)
    .innerJoin(a, eq(a.id, ossEinnahmen.allocationId))
    .innerJoin(b, eq(b.id, a.transactionId))
    .where(sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`)
    .orderBy(ossEinnahmen.leistungstag, a.id);
  const kasse = await q
    .select({
      id: c.id,
      amount: c.amount,
      kategorie: c.taxTreatment,
      satz: c.taxRate,
      datum: c.date,
      kunde: c.text,
      land: ossBareinnahmen.land,
      tag: ossBareinnahmen.leistungstag,
    })
    .from(ossBareinnahmen)
    .innerJoin(c, eq(c.id, ossBareinnahmen.cashEntryId))
    .where(sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`)
    .orderBy(ossBareinnahmen.leistungstag, c.id);
  return [
    ...bank.flatMap(({ kategorie, satz, amount, ...z }): OssEinnahme[] => {
      if (!kategorie || !istOss(kategorie) || satz === null) return [];
      const { base: netto, tax: steuer } = kategorieAnteil({ kategorie, steuersatz: satz }, amount);
      return [{ ...z, quelle: "bank", behandlung: kategorie, satz, netto, steuer }];
    }),
    ...kasse.flatMap(({ kategorie, satz, amount, ...z }): OssEinnahme[] => {
      if (!kategorie || !istOss(kategorie) || satz === null) return [];
      const { base: netto, tax: steuer } = bareinnahmeAnteil({ behandlung: kategorie, steuersatz: satz }, amount);
      return [{ ...z, quelle: "kasse", transactionId: null, behandlung: kategorie, satz, netto, steuer }];
    }),
  ];
}
