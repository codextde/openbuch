import {
  type Cents,
  EINNAHME_KATEGORIEN,
  type PaymentProvider,
  providerMatcher,
  recordedTaxShares,
  TAX_OFFICE,
  type TaxShare,
  type TopfEingang,
} from "@haben/core";
import { sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { bankNotPrivateMarkedSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { invoiceTotalsById } from "../rechnungen/index.ts";

/*
 * Was die Töpfe füllt: Einnahmen auf Geschäftskonten und Konten von Zahlungsdienstleistern. Zugeordnetes zählt nach seiner
 * Buchung; Umbuchungen, Privateinlagen, Darlehen, Steuererstattungen und Gutschriften von Lieferanten sind keine Einnahme.
 * Noch nicht Zugeordnetes zählt mit, außer es kommt erkennbar vom Finanzamt, von einem eigenen Konto (auch unter seiner früheren
 * IBAN) oder von einem Zahlungsdienstleister, dessen Verkäufe schon auf seinem eigenen Konto stehen.
 */

/** Einnahmen, die nicht über eine Kategorie laufen */
const EIGENE_ARTEN = ["mahnerloes", "zinsertrag"] as const;

/** Arten zur Auswahl in der Regel eines Topfs */
export const TOPF_EINNAHMEN: { key: string; label: string }[] = [
  { key: "rechnung", label: "Bezahlte Rechnungen" },
  { key: "offen", label: "Noch nicht zugeordnet" },
  ...Object.entries(EINNAHME_KATEGORIEN).map(([key, { label }]) => ({ key, label })),
  { key: "mahnerloes", label: "Mahngebühren und Verzugszinsen" },
  { key: "zinsertrag", label: "Zinserträge" },
];

interface Zeile extends Record<string, unknown> {
  id: string;
  datum: string;
  konto: string;
  offen: string;
  name: string;
  zweck: string;
  verwendung: string;
  eigen: boolean;
  gilt: boolean;
  kind: string | null;
  category: string | null;
  tax_rate: number | null;
  tax_shares: TaxShare[] | null;
  tax_shares_invoice_id: string | null;
  amount: string | null;
  invoice_id: string | null;
  contact_id: string | null;
}

/** Je Umsatz und Zuordnung eine Zeile, Umsätze ohne Zuordnung mit einer */
const zeilen = (q: Db | Tx, ab: string) =>
  q.execute<Zeile>(sql`
    select ${schema.bankTransactions}.id, ${schema.bankTransactions}.booking_date::text as datum, ${schema.bankTransactions}.bank_account_id as konto,
           ${bankOpenAmountSql}::text as offen, ${schema.bankTransactions}.counterparty_name as name,
           k.purpose::text as zweck, ${schema.bankTransactions}.purpose as verwendung,
           (exists (select 1 from bank_accounts e where e.iban = ${schema.bankTransactions}.counterparty_iban)
            or exists (select 1 from openbuch_konto_ibans f where f.iban = ${schema.bankTransactions}.counterparty_iban)) as eigen,
           ${bankNotPrivateMarkedSql} as gilt,
           a.kind::text, a.category, a.tax_rate, a.tax_shares, a.tax_shares_invoice_id, a.amount::text, a.invoice_id, i.contact_id
      from ${schema.bankTransactions}
      join bank_accounts k on k.id = ${schema.bankTransactions}.bank_account_id
      left join allocations a on a.transaction_id = ${schema.bankTransactions}.id and a.reverses_id is null
           and not exists (select 1 from allocations r where r.reverses_id = a.id)
      left join invoices i on i.id = a.invoice_id
     where ${schema.bankTransactions}.booking_date >= ${ab} and k.excluded_at is null and k.purpose in ('geschaeft', 'zahlungsdienstleister')
     order by ${schema.bankTransactions}.booking_date, ${schema.bankTransactions}.id, a.created_at, a.id`);

/** Erkennt die Auszahlung eines Dienstleisters auf ein Bankkonto; `seit`: Vorher kennt OpenBuch dessen Verkäufe nicht, dann zählt die Auszahlung */
async function auszahlungErkennen(q: Db | Tx): Promise<(r: Zeile) => boolean> {
  const konten = await q.execute<{ provider: PaymentProvider; seit: string }>(sql`
    select k.provider, min(t.booking_date)::text as seit from bank_accounts k join bank_transactions t on t.bank_account_id = k.id
     where k.purpose = 'zahlungsdienstleister' and k.excluded_at is null group by k.id`);
  const anbieter = konten.map(({ provider, seit }) => ({ seit, passt: providerMatcher({ provider }) }));
  return (r) =>
    r.zweck !== "zahlungsdienstleister" && anbieter.some((a) => a.seit <= r.datum && a.passt?.({ counterpartyName: r.name, purpose: r.verwendung }));
}

const enthalteneSteuer = (brutto: Cents, satz: number): Cents => brutto - Math.round((brutto * 10_000) / (10_000 + satz));

export async function topfEingaenge(ab: string, q: Db | Tx = db): Promise<TopfEingang[]> {
  const rows = await zeilen(q, ab);
  const istAuszahlung = await auszahlungErkennen(q);
  const totals = await invoiceTotalsById([...new Set(rows.flatMap((r) => (r.kind === "invoice" && r.invoice_id ? [r.invoice_id] : [])))], q);
  const ergebnis: TopfEingang[] = [];
  const gesehen = new Set<string>();
  for (const r of rows) {
    const basis = { umsatzId: r.id, datum: r.datum, konto: r.konto };
    if (!gesehen.has(r.id)) {
      gesehen.add(r.id);
      const offen = Number(r.offen);
      if (offen > 0 && r.gilt && !r.eigen && !TAX_OFFICE.test(r.name) && !istAuszahlung(r))
        ergebnis.push({ ...basis, betrag: offen, steuer: 0, kontakt: null, art: "offen" });
    }
    const betrag = Number(r.amount ?? 0);
    if (betrag === 0) continue;
    if (r.kind === "invoice" && r.invoice_id) {
      const summen = totals.get(r.invoice_id);
      const shares = summen ? recordedTaxShares(summen, betrag, r.tax_shares_invoice_id === r.invoice_id ? r.tax_shares : null) : [];
      ergebnis.push({ ...basis, betrag, steuer: shares.reduce((s, t) => s + t.tax, 0), kontakt: r.contact_id, art: "rechnung" });
    } else if (r.kind === "kategorie" && r.category && Object.hasOwn(EINNAHME_KATEGORIEN, r.category)) {
      ergebnis.push({ ...basis, betrag, steuer: enthalteneSteuer(betrag, r.tax_rate ?? 0), kontakt: null, art: r.category });
    } else if (EIGENE_ARTEN.some((art) => art === r.kind)) {
      ergebnis.push({ ...basis, betrag, steuer: 0, kontakt: null, art: r.kind! });
    }
  }
  return ergebnis;
}
