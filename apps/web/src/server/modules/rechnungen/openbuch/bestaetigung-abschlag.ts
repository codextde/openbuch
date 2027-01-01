import {
  arbeitskostenJeSatz,
  finalAbschlaege,
  formatEuro,
  orderRateAmounts,
  type PaymentPlanRow,
  planProblem,
  planSchedule,
  planShareSchema,
  type ScheduledRow,
  TAX_TREATMENTS,
} from "@haben/core";
import { texts } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { setzePlanzeile } from "../belegangaben.ts";
import { ConfirmationInvoiceError, confirmationToInvoice, entwurfZurBestaetigung, gesperrteBestaetigung } from "../confirmation-invoice.ts";
import { insertDraft } from "../invoice-drafts.ts";
import type { Invoice } from "../invoices.ts";
import { orderCalculation } from "../quote-calculation.ts";
import { abschlagspositionen, planStand } from "../quote-plan.ts";
import { getQuote, rechnungenMitRest } from "../quotes-read.ts";
import { mengenrechnung } from "./bestaetigung-abschlaege.ts";

/*
 * Abschlags- und Schlussrechnung zur Auftragsbestätigung. Der Zahlungsplan kommt aus dem Angebot und wird auf den bestätigten Auftrag
 * gerechnet; ohne Plan nennt man je Abschlag Prozent oder Betrag.
 */

type Bestaetigung = typeof schema.orderConfirmations.$inferSelect;

/** Was ein neuer Abschlag berechnet: eine Zeile des Plans oder ein eigener Anteil am Auftrag */
export const abschlagWahlSchema = z.union([z.object({ planRow: z.int().min(0).max(100) }), z.object({ share: planShareSchema })]);
export type AbschlagWahl = z.output<typeof abschlagWahlSchema>;

const summen = ({ document }: Pick<Bestaetigung, "document">) => orderRateAmounts(document.totals, document.priceMode ?? "netto");

/** Beträge der Zeilen auf den bestätigten Auftrag, dazu dessen Summe im Preismodus und brutto */
function planZurBestaetigung(confirmation: Pick<Bestaetigung, "document">, zeilen: PaymentPlanRow[]) {
  const amounts = summen(confirmation);
  const total = amounts.reduce((summe, satz) => summe + satz.amount, 0);
  return { rows: planSchedule(zeilen, amounts, confirmation.document.priceMode ?? "netto"), total, gross: confirmation.document.totals.gross };
}

/** Zahlungsplan des Angebots; leer ohne einen. Feste Beträge gelten nur für den ganzen Auftrag, nicht für eine Teilbestätigung */
async function planDesAngebots({ quoteId, document }: Pick<Bestaetigung, "quoteId" | "document">, q: Db | Tx): Promise<PaymentPlanRow[]> {
  const data = quoteId ? await getQuote(quoteId, q) : null;
  if (!data) return [];
  const ganzerAuftrag = orderCalculation(data.quote, data.lines, data.choices).totals.gross === document.totals.gross;
  return ganzerAuftrag || data.quote.paymentPlan.every((zeile) => zeile.share.kind !== "betrag") ? data.quote.paymentPlan : [];
}

const abschlaegeZu = (confirmationId: string, q: Db | Tx) => rechnungenMitRest(eq(schema.invoices.orderConfirmationId, confirmationId), q);

/** Für die Seite der Bestätigung: Plan mit Stand je Zeile, Abschläge und was als Nächstes geht; null ohne Bestätigung */
export async function bestaetigungAbrechnung(confirmationId: string, today: string) {
  const [confirmation] = await db.select().from(schema.orderConfirmations).where(eq(schema.orderConfirmations.id, confirmationId));
  if (!confirmation) return null;
  const { document } = confirmation;
  const zeilen = await planDesAngebots(confirmation, db);
  const schedule = planZurBestaetigung(confirmation, zeilen);
  const billing = (await abschlaegeZu(confirmationId, db)).filter((rechnung) => rechnung.variant !== null);
  const abschlaege = billing.filter((rechnung) => rechnung.variant === "abschlag" && !rechnung.cancelled);
  const ohneAbschlag = await mengenrechnung(db, confirmationId);
  return {
    plan: zeilen.length > 0 ? { ...(await planStand(schedule, billing, today)), problem: planProblem(zeilen, schedule.total) } : null,
    abschlaege: abschlaege.map(({ id, number, status, gross, rest }) => ({ id, number, status, gross: status === "final" ? rest : gross })),
    gesamt: document.totals.gross,
    priceMode: document.priceMode ?? "netto",
    currency: document.currency ?? "EUR",
    taxed: TAX_TREATMENTS[document.taxTreatment ?? "regulaer"].showsVat,
    /** Noch keine Rechnung über Mengen der Bestätigung, auch kein Entwurf: Abschläge gehen */
    abschlagMoeglich: ohneAbschlag === null,
    /** Mindestens ein Abschlag, den die Schlussrechnung abzieht */
    schlussMoeglich: finalAbschlaege(billing).length > 0,
  };
}

/** Die gewählte Zeile und ihre Beträge; ein eigener Abschlag bekommt die nächste Nummer */
async function gewaehlteZeile(tx: Tx, confirmation: Bestaetigung, wahl: AbschlagWahl, laufend: { paymentPlanRow: number | null }[]) {
  if ("share" in wahl) {
    if (wahl.share.kind === "rest") throw new ConfirmationInvoiceError("Wähle für den Abschlag einen Prozentsatz oder einen Betrag.");
    const zeilen: PaymentPlanRow[] = [
      { label: "Abschlag", share: wahl.share, due: "" },
      { label: "Schlussrechnung", share: { kind: "rest" }, due: "" },
    ];
    return { nummer: laufend.length + 1, zeile: planZurBestaetigung(confirmation, zeilen).rows[0]! };
  }
  const zeilen = await planDesAngebots(confirmation, tx);
  const zeile = zeilen[wahl.planRow];
  if (!zeile) throw new ConfirmationInvoiceError("Diese Zeile gibt es im Zahlungsplan nicht.");
  if (zeile.share.kind === "rest") throw new ConfirmationInvoiceError("Den Rest rechnest du mit der Schlussrechnung ab.");
  if (laufend.some((rechnung) => rechnung.paymentPlanRow === wahl.planRow)) {
    throw new ConfirmationInvoiceError(`Zu Zeile ${wahl.planRow + 1} des Zahlungsplans gibt es schon eine Abschlagsrechnung.`);
  }
  const plan = planZurBestaetigung(confirmation, zeilen);
  const problem = planProblem(zeilen, plan.total);
  if (problem) throw new ConfirmationInvoiceError(`${problem}.`);
  return { nummer: wahl.planRow + 1, zeile: plan.rows[wahl.planRow]! };
}

function abschlagstext({ number, issueDate, document }: Bestaetigung, nummer: number, zeile: ScheduledRow): string {
  const t = texts(document.language ?? "de", document.currency ?? "EUR");
  const anteil = zeile.share.kind === "prozent" ? t.percent(zeile.share.value) : null;
  return t.planAbschlagBestaetigung(nummer, zeile.label, anteil, number, t.date(issueDate));
}

/** Entwurf einer Abschlagsrechnung zur Bestätigung, je Steuersatz eine Position */
export async function confirmationToAdvance(actor: string, confirmationId: string, today: string, wahl: AbschlagWahl): Promise<Invoice> {
  return withActor(actor, async (tx) => {
    const gesperrt = await gesperrteBestaetigung(tx, confirmationId);
    const { confirmation, order } = gesperrt;
    const menge = await mengenrechnung(tx, confirmationId);
    if (menge) {
      throw new ConfirmationInvoiceError(
        `Zur Auftragsbestätigung gibt es schon ${menge.number ? `Rechnung ${menge.number}` : "einen Rechnungsentwurf"} über die Positionen; Abschläge gehen dann nicht mehr.`,
      );
    }
    const laufend = (await abschlaegeZu(confirmationId, tx)).filter((rechnung) => !rechnung.cancelled);
    const { nummer, zeile } = await gewaehlteZeile(tx, confirmation, wahl, laufend);
    const { document } = confirmation;
    const berechnet = laufend.reduce((summe, rechnung) => summe + (rechnung.status === "final" ? rechnung.rest : rechnung.gross), 0);
    if (zeile.gross <= 0) throw new ConfirmationInvoiceError("Der Abschlag braucht einen Betrag über null.");
    if (berechnet + zeile.gross > document.totals.gross) {
      throw new ConfirmationInvoiceError(
        `Mit diesem Abschlag wären ${formatEuro(berechnet + zeile.gross)} berechnet, der Auftrag hat ${formatEuro(document.totals.gross)}.`,
      );
    }
    const anteile = order.some((line) => line.arbeitskosten) ? arbeitskostenJeSatz(order.map(alsArbeitszeile), document.discount ?? null) : null;
    const invoice = await insertDraft(
      tx,
      {
        ...(await entwurfZurBestaetigung(tx, gesperrt, today, { dateOnFinalize: true })),
        serviceFrom: document.serviceFrom ?? null,
        serviceTo: document.serviceTo ?? null,
        variant: "abschlag",
        groupedNumbering: false,
        lines: abschlagspositionen(zeile, abschlagstext(confirmation, nummer, zeile), anteile, document.language ?? "de"),
      },
      { orderConfirmationId: confirmationId },
    );
    if ("planRow" in wahl) await setzePlanzeile(tx, invoice.id, wahl.planRow);
    return invoice;
  });
}

/** Schlussrechnung über alles, was die Bestätigung nennt; zieht ihre festgeschriebenen Abschläge ab */
export const confirmationToFinal = (actor: string, confirmationId: string, today: string): Promise<Invoice> =>
  confirmationToInvoice(actor, confirmationId, today, { schluss: true, dateOnFinalize: true });

type Position = Bestaetigung["document"]["lines"][number];
const alsArbeitszeile = (line: Position) => ({
  ...line,
  taxRate: line.taxRate as 1900 | 700 | 0,
  discount: line.discount ?? null,
  arbeitskosten: line.arbeitskosten ?? false,
  arbeitsanteil: line.arbeitsanteil ?? null,
});
