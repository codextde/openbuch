import { documentDiscountProblem } from "@haben/core";
import { texts } from "@haben/dokumente";
import { BELEG_POSITIONEN_MAX } from "../../../lib/belegpositionsgrenze.ts";
import type { Tx } from "../../db/index.ts";
import type { Company, Contact } from "../stammdaten/index.ts";
import { folgerechnungTexte } from "./beleg-markenprofil.ts";
import { angebotsangaben, zahlungAus } from "./belegangaben.ts";
import type { DraftInput } from "./draft-schema.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Quote } from "./quote-draft-schema.ts";
import { fortgefuehrteTexte } from "./texte-fortfuehren.ts";

/** Zahlungsbedingung, Name des Datums, Einleitung und Hinweis, die eine Rechnung aus dem Angebot bekommt */
export async function angabenAusAngebot(
  tx: Tx,
  quote: Quote,
  { intro, company, contact, letterheadProfileId }: { intro: string; company: Company; contact: Contact | null; letterheadProfileId: string | null },
) {
  const t = texts(quote.language);
  const { paymentTerm, dateKind } = await angebotsangaben(tx, quote.id);
  const { extras, ...zahlung } = zahlungAus(paymentTerm, company, contact);
  return {
    ...zahlung,
    extras: { ...extras, dateKind },
    intro: (await fortgefuehrteTexte({ intro, note: quote.note }, "rechnung", letterheadProfileId, tx)).intro,
    note: (await folgerechnungTexte(tx, letterheadProfileId, "", t.fromQuote(quote.number ?? "", t.date(quote.issueDate)))).note,
  };
}

/** Zahl der Positionen und Gesamtrabatt, wie draftSchema sie prüft */
export function pruefePositionen(lines: DraftInput["lines"], discount: DraftInput["discount"]): void {
  if (lines.length > BELEG_POSITIONEN_MAX) {
    throw new InvoiceError(`Höchstens ${BELEG_POSITIONEN_MAX} Positionen je Rechnung, mit den Positionen des Angebots.`);
  }
  const problem = documentDiscountProblem(lines, discount);
  if (problem) throw new InvoiceError(problem);
}
