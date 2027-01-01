import { type Cents, formatDecimal } from "@haben/core";
import { sql } from "drizzle-orm";
import { schema } from "../../../db/index.ts";

/*
 * Ein Beleg, der überwiesen wird, bevor er gebucht ist: Dann gibt es eine vorbereitete Überweisung zu ihm (zahlungen/vorab.ts).
 * Betrag und Empfänger stehen am ungebuchten Beleg nicht immer schon; dann gilt, was die Person beim Vorbereiten eingab.
 */

const d = schema.documents;
const vorbereitet = (spalte: "betrag" | "empfaenger") =>
  sql`(select u.${sql.raw(spalte)} from openbuch_ueberweisungen u where u.document_id = ${d.id} and u.art = 'beleg' order by u.created_at desc limit 1)`;

/** Ungebucht und nicht abgelegt, mit einer Überweisung aus OpenBuch */
export const VORAB_BEZAHLT = sql`(${d.status} <> 'gebucht' and ${d.abgelegtAm} is null
  and exists (select 1 from openbuch_ueberweisungen u where u.document_id = ${d.id} and u.art = 'beleg'))`;

/** Gesamtbetrag des Belegs aus den Positionen, vor dem Buchen auch wie gelesen; null, solange keiner dasteht */
export const belegGesamt =
  sql<Cents | null>`case when ${d.status} = 'gebucht' then ${d.gross} else nullif(coalesce(nullif(${d.gross}, 0), ${d.statedGross}, 0), 0) end`.mapWith(Number);

/** Wie `belegGesamt`, ohne Betrag am Beleg der vorbereitete */
export const vorabBetrag = sql<Cents>`coalesce(${belegGesamt}, ${vorbereitet("betrag")}, 0)`.mapWith(Number);

export const vorabEmpfaenger = sql<string>`case when ${d.status} = 'gebucht' or btrim(${d.supplierName}) <> '' then ${d.supplierName}
  else coalesce(${vorbereitet("empfaenger")}, '') end`;

/** Verwendungszweck: Rechnungsnummer des Lieferanten, sonst das Datum; mit Skonto der Abzug, damit der Lieferant ihn sieht */
export function remittanceFor(c: { documentDate: string | null; invoiceNumber: string }, skonto: { percent: number; amount: Cents } | null): string {
  const [year, month, day] = (c.documentDate ?? "").split("-");
  const reference = c.invoiceNumber.trim() || (c.documentDate ? `Rechnung vom ${day}.${month}.${year}` : "Rechnung");
  if (!skonto) return reference;
  const percent = (skonto.percent / 100).toFixed(2).replace(".", ",");
  return `${reference} abzgl. ${percent} Prozent Skonto ${formatDecimal(skonto.amount)} EUR`;
}
