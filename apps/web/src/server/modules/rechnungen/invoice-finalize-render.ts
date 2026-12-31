import { buildEInvoice } from "@haben/dokumente";
import type { Tx } from "../../db/index.ts";
import type { openBooks } from "../buchhaltung/index.ts";
import { zahllinkFuerBlatt } from "../kundenlinks/index.ts";
import { loadLetterhead, loadUnitCodes, withCustomLayout } from "../stammdaten/index.ts";
import { deductedRefs } from "./advance-deductions.ts";
import { belegSaetze } from "./beleg-markenprofil.ts";
import { rechnungsangaben } from "./belegangaben.ts";
import { rechnungMitPlatzhaltern } from "./beleg-platzhalter.ts";
import { withDeliveryNoteText } from "./delivery-note-text.ts";
import { eRechnungZuGross } from "./e-rechnung-groesse.ts";
import { eRechnungUnterlagen } from "./e-rechnung-unterlagen.ts";
import { documentFor } from "./invoice-document.ts";
import { InvoiceError } from "./invoice-error.ts";
import { invoiceDocumentTotals } from "./invoice-taxes.ts";
import type { Invoice, InvoiceLine } from "./invoices.ts";
import { type correctionRecalculation, withRecalculatedNets } from "./korrektur-neuberechnung.ts";
import { directDebitFor } from "./lastschrift.ts";
import { renderTimesheet, storeTimesheet } from "./stundennachweis.ts";

type DocumentArgs = Parameters<typeof documentFor>;

/**
 * Beleg, PDF und XML der Rechnung und ihr Stundennachweis (#417), alles vor dem ersten Schreiben (finalizeDraft); mit
 * „Anhänge in die E-Rechnung“ stehen Anhänge und Nachweis im XML, das dann höchstens MAX_E_RECHNUNG_BYTES (e-rechnung-groesse.ts) groß ist. Die
 * Datei des Nachweises liegt danach schon im Dateispeicher (storeTimesheet). Die Platzhalter in Einleitung und Hinweis
 * (#1334) löst der Beleg mit Nummer und Beträgen auf; so stehen sie auch in der Rechnung.
 */
export async function renderFinal(
  tx: Tx,
  invoice: Invoice,
  lines: InvoiceLine[],
  recalculated: Awaited<ReturnType<typeof correctionRecalculation>>,
  totals: DocumentArgs[3],
  parts: { seller: DocumentArgs[4]; buyer: DocumentArgs[5]; number: string; reference: DocumentArgs[7]; company: Awaited<ReturnType<typeof openBooks>> },
) {
  const { seller, buyer, number, reference, company } = parts;
  const doc = rechnungMitPlatzhaltern(
    documentFor(
      invoice,
      await withDeliveryNoteText(tx, withRecalculatedNets(lines, recalculated), invoice.language),
      recalculated?.documentTotals ?? (await invoiceDocumentTotals(invoice.id, tx)),
      totals,
      seller,
      buyer,
      number,
      reference,
      await deductedRefs(lines, tx),
      await directDebitFor(invoice, company, tx),
      await loadUnitCodes(tx),
    ),
    await belegSaetze(tx, company, { ...invoice, seller }),
    await rechnungsangaben(tx, invoice.id),
  );
  // Gestaltung des Markenprofils, das der Verkäufer nennt (#245)
  const letterhead = await loadLetterhead(tx, seller.profil?.id ?? invoice.letterheadProfileId);
  const zahllink = await zahllinkFuerBlatt(tx, { ...invoice, gross: doc.totals.gross }, { number, buyer: doc.buyer });
  // Der Nachweis entsteht vor dem XML, damit er mit „Anhänge in die E-Rechnung“ hineinkommt (#1279)
  const timesheet = await renderTimesheet(tx, invoice.id, doc, letterhead);
  const supportingDocuments = invoice.attachmentsInEInvoice ? await eRechnungUnterlagen(tx, invoice, timesheet) : [];
  const rendered = await withCustomLayout(
    "rechnung",
    letterhead,
    (lh) => buildEInvoice({ ...doc, ...zahllink.link, ...lh, ...(supportingDocuments.length > 0 ? { supportingDocuments } : {}) }),
    tx,
  );
  const zuGross = eRechnungZuGross(Buffer.byteLength(rendered.xml, "utf8"));
  if (zuGross) throw new InvoiceError(zuGross);
  return { doc, rendered, nachweis: await storeTimesheet(tx, timesheet), zahllinkSpeichern: zahllink.speichern };
}
