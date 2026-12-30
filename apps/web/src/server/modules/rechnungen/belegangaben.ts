import {
  type Belegbedingung,
  type Cents,
  computeInvoice,
  einbehaltBetrag,
  geltendeBedingung,
  type SkontoStufe,
  sortSkonto,
  zahlungsVorgabe,
} from "@haben/core";
import { bedingungAufAngebot } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { invoiceExtras, quoteExtras, recurringExtras } from "../../db/openbuch/belegangaben.ts";
import { today } from "../../today.ts";
import { bedingungFuerKunden, type Company, type Contact, freistellungAm, kontaktangaben, kontaktVorgaben, setzeKontaktVorgaben } from "../stammdaten/index.ts";
import { type DraftInput, effectivePriceMode, type LineInput } from "./draft-schema.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Invoice } from "./invoices.ts";
import type { Quote } from "./quote-draft-schema.ts";

/*
 * Angaben eines Belegs neben den versiegelten Tabellen (db/openbuch/belegangaben.ts): übernommene Zahlungsbedingung, eigener Titel,
 * Bezeichnung des Datums, abgeschaltete QR-Codes. In der Eingabe heißt ein fehlendes Feld: Ein neuer Beleg nimmt die Vorgabe des
 * Kunden, ein gespeicherter behält, was er hat. So brauchen API, Import und Vorlagen sie nicht zu kennen.
 */

export type Rechnungsangaben = Omit<typeof invoiceExtras.$inferSelect, "id">;
export type Angebotsangaben = Omit<typeof quoteExtras.$inferSelect, "id">;

const OHNE_BAU = { planRow: null, retentionPercent: null, retentionAmount: null, retentionDue: null, exemptionNote: false };
const OHNE_KORREKTUR = { reason: null, reasonPrinted: false, concerns: null };
export const OHNE_ANGABEN: Rechnungsangaben = {
  paymentTerm: null,
  noGiroCode: false,
  noPaymentLink: false,
  title: null,
  dateKind: null,
  ...OHNE_BAU,
  ...OHNE_KORREKTUR,
};
const ANGEBOT_OHNE_ANGABEN: Angebotsangaben = { paymentTerm: null, title: null, dateKind: null };

export async function rechnungsangaben(q: Db | Tx, invoiceId: string): Promise<Rechnungsangaben> {
  const [row] = await q.select().from(invoiceExtras).where(eq(invoiceExtras.id, invoiceId));
  if (!row) return OHNE_ANGABEN;
  const { id: _id, ...angaben } = row;
  return angaben;
}

export async function angebotsangaben(q: Db | Tx, quoteId: string): Promise<Angebotsangaben> {
  const [row] = await q.select().from(quoteExtras).where(eq(quoteExtras.id, quoteId));
  if (!row) return ANGEBOT_OHNE_ANGABEN;
  const { id: _id, ...angaben } = row;
  return angaben;
}

/** Genannte Felder über den bisherigen */
function ergaenzt<T extends object>(bisher: T, eingabe: { [K in keyof T]?: T[K] | undefined } | undefined): T {
  return { ...bisher, ...Object.fromEntries(Object.entries(eingabe ?? {}).filter(([, wert]) => wert !== undefined)) };
}

/** Vorgabe des Kunden für eine neue Rechnung */
export async function rechnungsangabenFuerKunden(q: Db | Tx, contactId: string | null): Promise<Rechnungsangaben> {
  const [paymentTerm, { noGiroCode, noPaymentLink }] = [await bedingungFuerKunden(q, contactId), await kontaktVorgaben(q, contactId)];
  const exemptionNote = (await freistellungAm(today(), q))?.preselect ?? false;
  return { ...OHNE_ANGABEN, paymentTerm, noGiroCode, noPaymentLink, exemptionNote };
}

/**
 * Speichert die Angaben zum Entwurf. Die Bedingung bleibt nur, solange Zahlungsziel und Skonto ihre sind; Storno und Korrektur zahlt
 * niemand, sie haben nur Titel, Datum und Grund. `leistung` ist die Rechnungssumme vor Abzug der Abschläge, Grundlage des Einbehalts.
 */
export async function speichereRechnungsangaben(
  tx: Tx,
  invoice: Pick<Invoice, "id" | "kind" | "correctsId" | "variant" | "contactId" | "paymentTermDays" | "skonto">,
  eingabe: Partial<Rechnungsangaben> | undefined,
  { neu, leistung }: { neu: boolean; leistung: Cents },
): Promise<void> {
  const bisher = neu ? await rechnungsangabenFuerKunden(tx, invoice.contactId) : await rechnungsangaben(tx, invoice.id);
  const { paymentTerm, noGiroCode, noPaymentLink, planRow, retentionPercent, retentionAmount, retentionDue, exemptionNote, ...rest } = ergaenzt(
    bisher,
    eingabe,
  );
  const { reason, reasonPrinted, concerns, ...kopf } = rest;
  const zahlung = invoice.kind === "rechnung" ? { paymentTerm: geltendeBedingung(paymentTerm, invoice), noGiroCode, noPaymentLink, exemptionNote } : {};
  const einbehalt = { percent: retentionPercent, amount: retentionAmount ?? 0 };
  const bau =
    invoice.kind === "rechnung" && invoice.variant === "abschlag"
      ? { planRow }
      : invoice.kind === "rechnung" && retentionDue && (retentionPercent !== null || retentionAmount !== null)
        ? { retentionPercent, retentionAmount: einbehaltBetrag(einbehalt, leistung), retentionDue }
        : {};
  const korrektur =
    invoice.kind === "rechnung"
      ? {}
      : { reason: reason || null, reasonPrinted: reasonPrinted && !!reason, concerns: invoice.correctsId || !concerns?.length ? null : concerns };
  const werte = { ...OHNE_ANGABEN, ...kopf, ...zahlung, ...bau, ...korrektur, title: kopf.title || null };
  if (ohneAbweichung(werte)) await tx.delete(invoiceExtras).where(eq(invoiceExtras.id, invoice.id));
  else
    await tx
      .insert(invoiceExtras)
      .values({ id: invoice.id, ...werte })
      .onConflictDoUpdate({ target: invoiceExtras.id, set: werte });
}

/** Rechnungssumme, bevor eine Schlussrechnung ihre Abschläge abzieht; Grundlage des Sicherheitseinbehalts */
export const summeVorAbzug = (input: DraftInput, lines: LineInput[]): Cents =>
  computeInvoice(
    lines.filter((line) => !line.deductionOf),
    effectivePriceMode(input),
    input.discount ?? null,
  ).totals.gross;

/** Zeile des Zahlungsplans an einem Abschlag zur Auftragsbestätigung; am Angebot steht sie in invoices.payment_plan_row */
export async function setzePlanzeile(tx: Tx, invoiceId: string, planRow: number): Promise<void> {
  await tx.insert(invoiceExtras).values({ id: invoiceId, planRow }).onConflictDoUpdate({ target: invoiceExtras.id, set: { planRow } });
}

export async function speichereAngebotsangaben(
  tx: Tx,
  quote: Pick<Quote, "id" | "contactId">,
  eingabe: Partial<Angebotsangaben> | undefined,
  { neu }: { neu: boolean },
): Promise<void> {
  const bisher = neu ? { ...ANGEBOT_OHNE_ANGABEN, paymentTerm: await bedingungFuerKunden(tx, quote.contactId) } : await angebotsangaben(tx, quote.id);
  const { title, ...rest } = ergaenzt(bisher, eingabe);
  const werte = { ...rest, title: title || null };
  if (ohneAbweichung(werte)) await tx.delete(quoteExtras).where(eq(quoteExtras.id, quote.id));
  else
    await tx
      .insert(quoteExtras)
      .values({ id: quote.id, ...werte })
      .onConflictDoUpdate({ target: quoteExtras.id, set: werte });
}

export type Vorlagenangaben = Omit<Rechnungsangaben, "dateKind" | keyof typeof OHNE_BAU | keyof typeof OHNE_KORREKTUR>;

export async function vorlagenangaben(q: Db | Tx, recurringId: string): Promise<Vorlagenangaben> {
  const [row] = await q.select().from(recurringExtras).where(eq(recurringExtras.id, recurringId));
  if (!row) return OHNE_ANGABEN;
  const { id: _id, ...angaben } = row;
  return angaben;
}

export async function speichereVorlagenangaben(tx: Tx, recurringId: string, eingabe: Partial<Vorlagenangaben> | undefined): Promise<void> {
  if (!eingabe) return;
  const { title, ...rest } = ergaenzt(await vorlagenangaben(tx, recurringId), eingabe);
  await tx
    .update(recurringExtras)
    .set({ ...rest, title: title || null })
    .where(eq(recurringExtras.id, recurringId));
}

/** Für die Rechnung eines Termins: Was die Vorlage nicht regelt, bleibt weg, dann gilt die Vorgabe des Kunden */
export const geregelteAngaben = (angaben: Partial<Vorlagenangaben>): Partial<Vorlagenangaben> =>
  Object.fromEntries(Object.entries(angaben).filter(([, wert]) => wert !== null && wert !== false));

/** Eine Zeile gibt es nur, wo etwas von der Vorgabe abweicht */
const ohneAbweichung = (werte: object) => Object.values(werte).every((wert) => wert === null || wert === false);

/** Zahlungsziel und Skonto der Rechnung aus einem Angebot oder einer Auftragsbestätigung: was dort steht, sonst die Vorgabe des Kunden */
export function zahlungAus(
  bedingung: Belegbedingung | null | undefined,
  company: Pick<Company, "paymentTermDays" | "skonto">,
  contact: Parameters<typeof zahlungsVorgabe<SkontoStufe>>[1],
): { paymentTermDays: number; skonto: SkontoStufe[]; extras: Partial<Rechnungsangaben> } {
  if (!bedingung) return { ...zahlungsVorgabe(company, contact), extras: {} };
  return { paymentTermDays: bedingung.paymentTermDays, skonto: sortSkonto(bedingung.skonto), extras: { paymentTerm: bedingung } };
}

interface Bestaetigung {
  number: string;
  document: { paymentTerm?: Belegbedingung };
}

/**
 * Die eine Zahlungsbedingung einer Rechnung zu mehreren Auftragsbestätigungen. Wo keine vereinbart ist, gilt die Vorgabe des Kunden,
 * auch für Lieferscheine ohne Bestätigung; verschiedene lehnt sie ab wie jeden anderen Unterschied.
 */
export async function gemeinsameBedingung(
  tx: Tx,
  bestaetigungen: readonly Bestaetigung[],
  { ohneBestaetigung, company, contact }: { ohneBestaetigung: boolean; company: Pick<Company, "paymentTermDays" | "skonto">; contact: Contact },
): Promise<Belegbedingung | null> {
  const [erste, ...weitere] = bestaetigungen;
  if (!erste) return null;
  const vorgabe = (await bedingungFuerKunden(tx, contact.id)) ?? { ...zahlungsVorgabe<SkontoStufe>(company, contact), textDe: "", textEn: "" };
  const inhalt = ({ paymentTermDays, skonto, textDe, textEn } = vorgabe) => JSON.stringify([paymentTermDays, sortSkonto(skonto), textDe, textEn]);
  const vereinbart = inhalt(erste.document.paymentTerm);
  const andere = weitere.find((bestaetigung) => inhalt(bestaetigung.document.paymentTerm) !== vereinbart);
  if (andere) {
    throw new InvoiceError(
      `Die Auftragsbestätigungen ${erste.number} und ${andere.number} unterscheiden sich (Zahlungsbedingung). Rechne ihre Lieferscheine getrennt ab.`,
    );
  }
  if (ohneBestaetigung && inhalt() !== vereinbart) {
    throw new InvoiceError(
      `Für Lieferscheine ohne Auftragsbestätigung gilt bei diesem Kunden eine andere Zahlungsbedingung als in der Auftragsbestätigung ${erste.number}. Rechne sie getrennt ab.`,
    );
  }
  return erste.document.paymentTerm ?? null;
}

/** Zahlungsbedingungen und Datumsart auf der Auftragsbestätigung; einen Titel wie „Kostenvoranschlag“ übernimmt sie nicht */
export const bestaetigungsangaben = ({ paymentTerm, dateKind }: Pick<Angebotsangaben, "paymentTerm" | "dateKind">, sprache: "de" | "en" | undefined) => ({
  ...(paymentTerm ? { paymentTerms: bedingungAufAngebot(paymentTerm, sprache) } : {}),
  ...(dateKind ? { dateKind } : {}),
});

/**
 * Speichert im Editor und merkt sich am Kunden, wenn dabei jemand GiroCode oder Zahlungslink an- oder abgeschaltet hat; eine Kopie
 * oder die API ändert die Vorgabe nicht. An der Laufkundschaft gälte sie für fremde Kunden
 */
export async function mitGemerktenQrCodes<T>(
  actor: string,
  id: string | null,
  draft: Pick<DraftInput, "contactId" | "extras">,
  speichern: () => Promise<T>,
): Promise<T> {
  const { contactId, extras } = draft;
  const vorher = id ? await rechnungsangaben(db, id) : await rechnungsangabenFuerKunden(db, contactId);
  const gespeichert = await speichern();
  const wahl = (feld: "noGiroCode" | "noPaymentLink") => (extras?.[feld] === vorher[feld] ? undefined : extras?.[feld]);
  const geaendert = { noGiroCode: wahl("noGiroCode"), noPaymentLink: wahl("noPaymentLink") };
  if (contactId && Object.values(geaendert).some((wert) => wert !== undefined) && !(await kontaktangaben(contactId)).systemkontakt)
    await withActor(actor, (tx) => setzeKontaktVorgaben(tx, contactId, geaendert));
  return gespeichert;
}
