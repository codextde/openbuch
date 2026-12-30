import { belegartWorte, discountFromColumns, nthRecurrenceDate, rabattImPreis, serienrhythmus, zeitraumAlsPlatzhalter } from "@haben/core";
import { db } from "../../../db/index.ts";
import { referenzWerte } from "../../../../lib/referenzen.ts";
import { contactPersonProblem, laufkundschaftId } from "../../stammdaten/index.ts";
import { rechnungsangaben } from "../belegangaben.ts";
import { uebernommenesMarkenprofil } from "../beleg-markenprofil.ts";
import { mitVorlage } from "../beleg-platzhalter.ts";
import { lineInputOf } from "../invoice-drafts.ts";
import { getInvoice, type Invoice, type InvoiceLine } from "../invoices.ts";
import { ohneWertePflichtfelder } from "../pflichtfeld-pruefung.ts";
import { RecurringError } from "../recurring-error.ts";

/* „Als wiederkehrende Rechnung“ an einer Rechnung: Vorbelegung der neuen Vorlage, wie recurring-from-quote.ts beim Angebot */

/** Warum aus der Rechnung keine Vorlage wird; null = es geht */
function problemMit(invoice: Pick<Invoice, "kind" | "variant" | "documentType" | "currency" | "contactId">, laufkundschaft: string | null): string | null {
  if (invoice.kind !== "rechnung") return "Aus einer Stornorechnung oder Korrektur entsteht keine wiederkehrende Rechnung.";
  if (invoice.variant !== null) return "Abschlags- und Schlussrechnungen gehören zu einem Auftrag, daraus entsteht keine wiederkehrende Rechnung.";
  if (invoice.documentType) return `Aus einer ${belegartWorte(invoice.documentType).wort} entsteht keine wiederkehrende Rechnung.`;
  if (invoice.currency !== "EUR") return "Wiederkehrende Rechnungen gibt es nur in Euro.";
  if (!invoice.contactId || invoice.contactId === laufkundschaft) return "Eine wiederkehrende Rechnung braucht einen Kunden mit eigenem Kontakt.";
  return null;
}

/** Was die Vorlage anders macht als die Rechnung; steht über dem Formular */
function hinweise(invoice: Invoice, alle: readonly InvoiceLine[], abweichung: number): string[] {
  const rabatt =
    invoice.discountPercent !== null || invoice.discountAmount !== null || alle.some((l) => l.discountPercent !== null || l.discountAmount !== null);
  return [
    rabatt &&
      `Der Rabatt steckt in den Einzelpreisen, eine Vorlage kennt keinen eigenen.${abweichung === 0 ? "" : " Die Summe weicht dadurch um einzelne Cent ab."}`,
    alle.some((l) => l.kaution) && "Die Kaution fehlt, sie fällt nur einmal an.",
    alle.some((l) => l.ownAccountId) && "Eigene Erlöskonten der Positionen übernimmt die Vorlage nicht, sie buchen auf das Standardkonto.",
    invoice.deliveryAddress !== null && "Die Lieferanschrift übernimmt die Vorlage nicht.",
    invoice.paymentMethod === "bereits_bezahlt" && "Statt „Bereits bezahlt“ gilt Überweisung.",
  ].filter((satz) => satz !== false);
}

/** Vorbelegung des Formulars „Neue Vorlage“ aus der Rechnung; der nächste Termin liegt ein Intervall nach ihr, frühestens heute */
export async function rechnungsTemplate(invoiceId: string, today: string) {
  const found = await getInvoice(invoiceId);
  if (!found) throw new RecurringError("Rechnung nicht gefunden.");
  const { invoice } = found;
  const alle = found.lines.filter((line) => !line.deductionOf);
  const problem = problemMit(invoice, await laufkundschaftId(db));
  if (problem) throw new RecurringError(problem);
  const { issueDate, serviceFrom, serviceTo } = invoice;
  const leistung = serviceFrom && serviceTo && serviceFrom !== serviceTo ? { from: serviceFrom, to: serviceTo } : null;
  const rhythmus = serienrhythmus(issueDate, leistung);
  const text = (wert: string) => zeitraumAlsPlatzhalter(wert, leistung);
  const { lines, abweichung } = rabattImPreis(
    alle.filter((line) => !line.kaution).map((line) => ({ ...lineInputOf(line), detail: line.detail ?? "" })),
    discountFromColumns(invoice.discountPercent, invoice.discountAmount),
  );
  const tag = Number(issueDate.slice(8, 10));
  const termine = Array.from({ length: 600 }, (_, n) => nthRecurrenceDate(issueDate, rhythmus.recurrence, tag, n + 1));
  const { dateKind: _datum, ...extras } = await rechnungsangaben(db, invoiceId);
  const { intro, note } = mitVorlage(invoice);
  const personAktiv = (await contactPersonProblem(db, invoice.contactId, invoice.contactPersonId)) === null;
  const name = (lines[0]?.description ?? "").replace(/\s*\{\w+\}/g, "").trim();
  return {
    invoiceId,
    number: invoice.number,
    hinweise: hinweise(invoice, alle, abweichung),
    vorlage: {
      name: text(name).replace(/\s*\{\w+\}/g, "") || `Rechnung ${invoice.number ?? ""}`.trim(),
      contactId: invoice.contactId!,
      contactPersonId: personAktiv ? invoice.contactPersonId : null,
      letterheadProfileId: (await uebernommenesMarkenprofil(db, invoice)) ?? null,
      format: invoice.format,
      paymentTermDays: invoice.paymentTermDays,
      paymentMethod: invoice.paymentMethod === "lastschrift" ? ("lastschrift" as const) : ("ueberweisung" as const),
      intro: text(intro),
      note: text(note),
      propertyRetention: invoice.propertyRetention,
      groupedNumbering: invoice.groupedNumbering,
      // Die Nummer eines Lieferscheins und der Wareneingang gehören zur einen Lieferung
      ...referenzWerte({ ...invoice, despatchAdviceReference: "", receivingAdviceReference: "" }),
      taxTreatment: invoice.taxTreatment,
      taxDetails: invoice.taxDetails,
      exemptionReason: invoice.exemptionReason,
      priceMode: invoice.priceMode,
      ...rhythmus,
      nextDate: termine.find((termin) => termin >= today) ?? today,
      extras,
      lines: (await ohneWertePflichtfelder(db, lines)).map(
        ({ ownAccountId: _konto, confirmationPosition: _position, deliveryNoteId: _lieferschein, kaution: _kaution, ...line }) => ({
          ...line,
          description: text(line.description),
          detail: text(line.detail),
          heading: text(line.heading ?? ""),
          textAfter: text(line.textAfter ?? ""),
        }),
      ),
    },
  };
}
