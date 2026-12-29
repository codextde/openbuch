import type { WriteOffKind } from "@haben/core";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { invoicePaymentGroups } from "../rechnungen/index.ts";

export interface PostenZahlung {
  id: string;
  datum: string;
  /** Betrag, um den der Posten kleiner wurde */
  betrag: number;
  art: "bank" | "bar" | "verrechnung" | WriteOffKind;
  text: string;
}

const inIds = (ids: string[]) => sql`= any(${sql.param(ids)}::uuid[])`;

type Zeile = { ziel: string; id: string; datum: string; betrag: string; art: PostenZahlung["art"]; text: string; reverses_id: string | null };

/**
 * Was die Posten bis zum Stand verringert hat (ohne Stand alles), dieselben Quellen wie paidByTarget (rechnungen/zahlungsstand.ts): Zuordnungen,
 * Bareinnahmen, Verrechnungen, Skonto und Ausbuchungen. Aufgehobene Zeilen fallen samt Gegenzeile weg, sobald beide zählen.
 */
async function zeilenJeZiel(spalte: "invoice_id" | "document_id", ids: string[], bis: string | undefined): Promise<Map<string, PostenZahlung[]>> {
  if (ids.length === 0) return new Map();
  const col = sql.raw(spalte);
  const alle = inIds(ids);
  const stand = bis ?? "infinity";
  const verrechnungen = sql.raw(spalte === "invoice_id" ? "invoice_settlements" : "document_settlements");
  const bar =
    spalte === "invoice_id"
      ? sql`union all select invoice_id, id, date::text, amount, 'bar', text, reverses_id from cash_entries where invoice_id ${alle} and date <= ${stand}`
      : sql``;
  const zeilen = [
    ...(await db.execute<Zeile>(sql`
      select a.${col} as ziel, a.id, coalesce(a.date, b.booking_date)::text as datum, a.amount as betrag, 'bank' as art, b.counterparty_name as text, a.reverses_id
        from allocations a join bank_transactions b on b.id = a.transaction_id
       where a.${col} ${alle} and coalesce(a.date, b.booking_date) <= ${stand}
      union all select ${col}, id, date::text, amount, kind, '', reverses_id from write_offs where ${col} ${alle} and date <= ${stand}
      union all select ${col}, id, date::text, amount, 'verrechnung', note, reverses_id from ${verrechnungen} where ${col} ${alle} and date <= ${stand}
      ${bar}
      order by datum, id`)),
  ];
  const aufgehoben = new Set(zeilen.flatMap((z) => (z.reverses_id ? [z.reverses_id] : [])));
  const vorzeichen = spalte === "invoice_id" ? 1 : -1;
  const je = new Map<string, PostenZahlung[]>();
  for (const { ziel, id, datum, betrag, art, text, reverses_id } of zeilen) {
    if (reverses_id || aufgehoben.has(id)) continue;
    const zahlung = { id, datum, betrag: vorzeichen * Number(betrag), art, text };
    je.set(ziel, [...(je.get(ziel) ?? []), zahlung]);
  }
  return je;
}

export const belegZahlungen = (ids: string[], bis: string | undefined) => zeilenJeZiel("document_id", ids, bis);

/** Zahlungen einer Rechnung können an ihren Vorgängern hängen (advance-payment-group.ts) */
export async function rechnungsZahlungen(ids: string[], bis: string | undefined): Promise<Map<string, PostenZahlung[]>> {
  const gruppen = await invoicePaymentGroups(ids, db, true);
  const je = await zeilenJeZiel("invoice_id", [...new Set([...gruppen.values()].flat())], bis);
  return new Map([...gruppen].map(([id, gruppe]) => [id, gruppe.flatMap((ziel) => je.get(ziel) ?? []).sort((a, b) => a.datum.localeCompare(b.datum))]));
}
