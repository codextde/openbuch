import {
  type BasisPoints,
  type Cents,
  istOss,
  kategorieAnteil,
  ossLand,
  ossQuartalVon,
  OSS_BEHANDLUNG_KEYS,
  type OssUmsatz,
  recordedTaxShares,
} from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { formatDate } from "../../../lib/format.ts";
import { ossEinnahmen } from "../../db/openbuch/oss.ts";
import { invoiceTotalsById, mixNachVerrechnungen } from "../rechnungen/index.ts";

/** Ein Umsatz der Meldung mit seinem Beleg */
export interface OssBeleg extends OssUmsatz {
  art: "rechnung" | "storno" | "korrektur" | "skonto" | "forderungsausfall" | "zahlung";
  /** Rechnung, Storno oder Korrektur mit dem Betrag; null bei einer Zahlung ohne Rechnung */
  invoiceId: string | null;
  transactionId?: string;
  nummer: string;
  /** Rechnung über die Leistung oder die Zuordnung der Zahlung */
  ursprungId: string;
  /** Tag des Belegs oder der Ausbuchung */
  datum: string;
  kunde: string;
}

/**
 * Alle Umsätze mit der Steuer des Ziellands. Es zählt das Quartal der Leistung (§ 13 Abs. 1 Nr. 1 Buchst. g UStG), auch für
 * Storno, Korrektur, Skonto und Forderungsausfall: Sie ändern die Bemessungsgrundlage dieser Leistung.
 */
export async function ossUmsaetze(q: Db | Tx = db): Promise<OssBeleg[]> {
  const i = schema.invoices;
  const t = schema.invoiceTaxes;
  const rechnungen = await q
    .select({
      id: i.id,
      kind: i.kind,
      nummer: i.number,
      buyer: i.buyer,
      issueDate: i.issueDate,
      leistungstag: sql<string>`coalesce(${i.serviceDate}, ${i.serviceTo}, ${i.serviceFrom}, ${i.issueDate})::text`,
      correctsId: i.correctsId,
      treatment: i.taxTreatment,
      details: i.taxDetails,
    })
    .from(i)
    .where(and(eq(i.status, "final"), inArray(i.taxTreatment, [...OSS_BEHANDLUNG_KEYS])));
  const jeId = new Map(rechnungen.map((r) => [r.id, r]));
  type Rechnung = (typeof rechnungen)[number];
  const ursprungVon = (r: Rechnung): Rechnung => {
    const original = r.kind === "rechnung" || !r.correctsId ? undefined : jeId.get(r.correctsId);
    return original ? ursprungVon(original) : r;
  };
  const stamm = (r: Rechnung) => {
    const ursprung = ursprungVon(r);
    const land = ossLand(ursprung.treatment, ursprung.details);
    if (!istOss(ursprung.treatment) || !land) throw new Error(`Rechnung ${r.nummer} ohne Land der Umsatzsteuer`);
    const { leistungstag: tag, id: ursprungId, buyer } = ursprung;
    return {
      quartal: ossQuartalVon(tag),
      behandlung: ursprung.treatment,
      land,
      tag,
      invoiceId: r.id,
      nummer: r.nummer ?? "",
      ursprungId,
      kunde: buyer?.name ?? "",
    };
  };
  const ids = [...jeId.keys()];
  const zahlungen = await ohneRechnung(q);
  if (ids.length === 0) return zahlungen;
  const steuern = await q.select().from(t).where(inArray(t.invoiceId, ids));
  const belege = steuern.map((zeile): OssBeleg => {
    const r = jeId.get(zeile.invoiceId)!;
    return { ...stamm(r), art: r.kind, datum: r.issueDate, satz: zeile.rate, netto: zeile.base, steuer: zeile.tax };
  });
  return [...belege, ...(await ausbuchungen(q, ids, (id) => stamm(jeId.get(id)!))), ...zahlungen].toSorted(
    (a, b) => a.tag.localeCompare(b.tag) || a.nummer.localeCompare(b.nummer, "de", { numeric: true }) || a.datum.localeCompare(b.datum),
  );
}

/** Direkt gebuchte Zahlungen vom Marktplatz oder Shop; eine aufgehobene Zuordnung zählt nicht mehr */
async function ohneRechnung(q: Db | Tx): Promise<OssBeleg[]> {
  const a = schema.allocations;
  const b = schema.bankTransactions;
  const zeilen = await q
    .select({
      id: a.id,
      transactionId: b.id,
      amount: a.amount,
      category: a.category,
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
  return zeilen.flatMap(({ id, amount, category, satz, datum, tag, ...z }): OssBeleg[] => {
    if (!category || !istOss(category) || satz === null) return [];
    const { base, tax } = kategorieAnteil({ kategorie: category, steuersatz: satz }, amount);
    const beleg = { art: "zahlung", invoiceId: null, ursprungId: id, nummer: formatDate(datum) } as const;
    return [{ ...beleg, ...z, quartal: ossQuartalVon(tag), behandlung: category, tag, datum, satz, netto: base, steuer: tax }];
  });
}

/** Skonto und Forderungsausfall mindern ihre Rechnung mit denselben Anteilen, wie sie gebucht sind; Gegenzeilen heben sie auf */
async function ausbuchungen(
  q: Db | Tx,
  ids: string[],
  stamm: (id: string) => Omit<OssBeleg, "art" | "datum" | "satz" | "netto" | "steuer">,
): Promise<OssBeleg[]> {
  const w = schema.writeOffs;
  const zeilen = await q
    .select()
    .from(w)
    .where(and(inArray(w.kind, ["skonto", "forderungsausfall"]), inArray(w.invoiceId, ids)));
  if (zeilen.length === 0) return [];
  const summen = await invoiceTotalsById([...new Set(zeilen.map((z) => z.invoiceId!))], q);
  const mix = await mixNachVerrechnungen(summen, q);
  return zeilen.flatMap((z) => {
    const id = z.invoiceId!;
    const voll = summen.get(id)!;
    const gespeichert = z.taxSharesInvoiceId === id ? z.taxShares?.map((s) => ({ rate: s.rate, base: -s.base, tax: -s.tax })) : null;
    return recordedTaxShares(voll, -z.amount, gespeichert, mix.get(id) ?? [voll]).map(
      (anteil: { rate: BasisPoints; base: Cents; tax: Cents }): OssBeleg => ({
        ...stamm(id),
        art: z.kind as "skonto" | "forderungsausfall",
        datum: z.date,
        satz: anteil.rate,
        netto: anteil.base,
        steuer: anteil.tax,
      }),
    );
  });
}
