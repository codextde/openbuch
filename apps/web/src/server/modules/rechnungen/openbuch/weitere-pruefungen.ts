import { advanceReportsPayments } from "@haben/core";
import type { Db, Tx } from "../../../db/index.ts";
import type { Company } from "../../stammdaten/index.ts";
import { invoiceVatDate } from "../invoice-tax.ts";
import type { Invoice, InvoiceLine } from "../invoices.ts";
import { bestaetigungsAbschlagIssues } from "./bestaetigung-abschlaege.ts";
import { freieKorrekturIssues } from "./freie-korrektur.ts";
import { freistellungIssues } from "./freistellung-beilegen.ts";
import { einbehaltIssues } from "./sicherheitseinbehalt.ts";

/** Prüfungen aus OpenBuch vor dem Festschreiben (finalizeIssues) */
export async function weitereIssues(invoice: Invoice, lines: InvoiceLine[], company: Company, q: Db | Tx): Promise<string[]> {
  return [
    ...(await freieKorrekturIssues(invoice, company, q)),
    ...(await schlussleistungIssues(invoice, q)),
    ...(await bestaetigungsAbschlagIssues(invoice, lines, q)),
    ...(await einbehaltIssues(invoice, q)),
    ...(await freistellungIssues(invoice, q)),
  ];
}

/** Bei § 13b folgt die Steuer der Rechnung (invoiceVatDate), dort zählt der Leistungstag selbst */
async function schlussleistungIssues(invoice: Invoice, q: Db | Tx): Promise<string[]> {
  if (invoice.kind !== "rechnung" || invoice.variant !== "schluss") return [];
  const leistung = advanceReportsPayments(invoice.taxTreatment) ? (invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate) : null;
  return (leistung ?? (await invoiceVatDate(invoice, q))) > invoice.issueDate ? ["Die Schlussleistung ist am Rechnungsdatum noch nicht erbracht"] : [];
}
