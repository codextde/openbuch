import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { cancelledIds } from "./cancelled-invoices.ts";
import { invoicedByPosition } from "./confirmation-invoiced.ts";
import { orderCalculation } from "./quote-calculation.ts";
import { getQuote, replacedBySql } from "./quotes-read.ts";

/*
 * Was ein Kunde bestellt hat und noch nicht berechnet ist, netto (docs/kontakte.md › Kennzahlen): angenommene Angebote nach
 * der Auswahl des Kunden und Auftragsbestätigungen, abzüglich der festgeschriebenen Rechnungen dazu. Ein Angebot mit
 * Bestätigungen zählt nach dem, was sie bestätigen, und nie mit mehr als dem Angebot.
 */

export interface Auftragsbestand {
  /** Netto in Euro */
  offen: number;
  auftraege: number;
  /** Aufträge in anderer Währung zählen nicht im Betrag: Einen Kurs bekommt erst die Rechnung */
  andereWaehrung: number;
}

type Auftrag = { waehrung: string; offen: number };
type Bestaetigung = Pick<typeof schema.orderConfirmations.$inferSelect, "id" | "quoteId" | "document">;

/** Nicht berechneter Teil einer Bestätigung nach Mengen, wie „Rechnung schreiben“ sie vorschlägt */
async function restDerBestaetigung({ id, document }: Bestaetigung, q: Db | Tx): Promise<number> {
  const { final } = await invoicedByPosition(q, id);
  const zeilen = document.lines.filter((l) => l.quantity > 0);
  const gesamt = zeilen.reduce((s, l) => s + l.net, 0);
  if (gesamt === 0) return 0;
  const rest = zeilen.reduce((s, l) => s + (l.net * Math.max(0, l.quantity - (final.get(l.position) ?? 0))) / l.quantity, 0);
  // Der Gesamtrabatt steht nur in der Summe, er verteilt sich auf den Rest
  return Math.round((rest * document.totals.net) / gesamt);
}

/** Was am Angebot schon berechnet ist: Abschläge, denn eine Rechnung über das ganze Angebot steht in quotes.invoice_id */
async function amAngebotBerechnet(quoteId: string, q: Db | Tx): Promise<number> {
  const i = schema.invoices;
  const [row] = await q
    .select({ netto: sql<string>`coalesce(sum(${i.net}), 0)` })
    .from(i)
    .where(and(eq(i.quoteId, quoteId), eq(i.kind, "rechnung"), eq(i.status, "final"), sql`${i.id} not in (${cancelledIds})`));
  return Number(row!.netto);
}

async function auftragAusAngebot(quoteId: string, bestaetigungen: readonly Bestaetigung[], q: Db | Tx): Promise<Auftrag> {
  const { quote, lines, choices } = (await getQuote(quoteId, q))!;
  // Ohne laufende Positionen: Die rechnet die wiederkehrende Rechnung ab (#4218), ihr Ende ist offen
  const { totals } = orderCalculation(quote, lines, choices);
  const bestaetigt = (await Promise.all(bestaetigungen.map((b) => restDerBestaetigung(b, q)))).reduce((s, rest) => s + rest, 0);
  const bestellt = bestaetigungen.length > 0 ? Math.min(bestaetigt, totals.net) : totals.net;
  return { waehrung: quote.currency, offen: Math.max(0, bestellt - (await amAngebotBerechnet(quoteId, q))) };
}

export async function auftragsbestand(contactId: string, q: Db | Tx = db): Promise<Auftragsbestand> {
  const { quotes, orderConfirmations } = schema;
  const [angebote, bestaetigungen] = await Promise.all([
    q
      .select({ id: quotes.id })
      .from(quotes)
      .where(
        and(
          eq(heutigerKontakt(quotes.id, quotes.contactId), contactId),
          eq(quotes.status, "final"),
          eq(quotes.decision, "angenommen"),
          isNull(quotes.invoiceId),
          sql`${replacedBySql} is null`,
        ),
      ),
    q
      .select({ id: orderConfirmations.id, quoteId: orderConfirmations.quoteId, document: orderConfirmations.document })
      .from(orderConfirmations)
      .where(eq(heutigerKontakt(orderConfirmations.id, orderConfirmations.contactId), contactId)),
  ]);
  const auftraege = await Promise.all([
    ...angebote.map(({ id }) =>
      auftragAusAngebot(
        id,
        bestaetigungen.filter((b) => b.quoteId === id),
        q,
      ),
    ),
    ...bestaetigungen
      .filter((b) => !b.quoteId)
      .map(async (b): Promise<Auftrag> => ({ waehrung: b.document.currency ?? "EUR", offen: await restDerBestaetigung(b, q) })),
  ]);
  const offene = auftraege.filter((a) => a.offen > 0);
  const inEuro = offene.filter((a) => a.waehrung === "EUR");
  return { offen: inEuro.reduce((s, a) => s + a.offen, 0), auftraege: inEuro.length, andereWaehrung: offene.length - inEuro.length };
}
