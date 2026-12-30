import { arbeitskostenFelder, discountFromColumns } from "@haben/core";
import type { z } from "zod";
import { referenzWerte } from "../../../lib/referenzen.ts";
import { deductionIds, type Invoice, type InvoiceLine, type listInvoices, type Rechnungsangaben, type Zahlungszeile } from "../rechnungen/index.ts";
import { rechnungsangabenOut } from "./openbuch/belegangaben.ts";
import { ratenOut } from "./openbuch/raten.ts";
import { deliveryAddressOf, type invoiceSchema, type invoiceSummarySchema } from "./schemas.ts";

/* Die Rechnung in den Antworten der REST-API: kurz für Listen, ganz mit Positionen und Zahlungen */

type ListRow = Awaited<ReturnType<typeof listInvoices>>[number];

interface Geladen {
  row: ListRow;
  invoice: Invoice;
  lines: InvoiceLine[];
  payments: Zahlungszeile[];
  angaben: Rechnungsangaben;
}

export function summaryOut(row: ListRow, baseUrl: string): z.output<typeof invoiceSummarySchema> {
  return {
    id: row.id,
    kind: row.kind,
    documentType: row.documentType,
    status: row.status,
    listStatus: row.listStatus,
    number: row.number,
    contactId: row.contactId,
    customer: row.customer,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    installments: row.raten && ratenOut(row.raten),
    net: row.net,
    gross: row.gross,
    paid: row.paid,
    open: row.open,
    externalSource: row.externalSource,
    externalId: row.externalId,
    paymentReference: row.paymentReference,
    recurringId: row.recurringId,
    recurringDate: row.recurringDate,
    url: `${baseUrl}/rechnungen/${row.id}`,
  };
}

export function invoiceOut({ row, invoice, lines, payments, angaben }: Geladen, baseUrl: string): z.output<typeof invoiceSchema> {
  return {
    ...summaryOut(row, baseUrl),
    ...rechnungsangabenOut(angaben),
    contactPersonId: invoice.contactPersonId,
    letterheadProfileId: invoice.letterheadProfileId,
    correctsId: invoice.correctsId,
    replacesInvoiceId: invoice.replacesInvoiceId,
    quoteId: invoice.quoteId,
    serviceFrom: invoice.serviceFrom,
    serviceTo: invoice.serviceTo,
    paymentTermDays: invoice.paymentTermDays,
    paymentMethod: invoice.paymentMethod,
    sepaMandateId: invoice.sepaMandateId,
    paidVia: invoice.paidVia,
    paidOn: invoice.paidOn,
    skonto: invoice.skonto,
    format: invoice.format,
    intro: invoice.intro,
    note: invoice.note,
    propertyRetention: invoice.propertyRetention,
    attachmentsInEInvoice: invoice.attachmentsInEInvoice,
    ...referenzWerte(invoice),
    deliveryAddress: deliveryAddressOf(invoice),
    language: invoice.language,
    taxTreatment: invoice.taxTreatment,
    exemptionReason: invoice.exemptionReason,
    taxDetails: invoice.taxDetails,
    priceMode: invoice.priceMode,
    currency: invoice.currency,
    exchangeRate: invoice.exchangeRate,
    tax: invoice.tax,
    variant: invoice.variant,
    deducts: invoice.variant === "schluss" ? deductionIds(lines) : [],
    discount: discountFromColumns(invoice.discountPercent, invoice.discountAmount),
    lines: lines.map(
      ({
        position,
        description,
        detail,
        itemNumber,
        quantity,
        unit,
        unitPrice,
        unitPriceExact,
        taxRate,
        net,
        heading,
        textAfter,
        subtotalAfter,
        hidePrice,
        articleId,
        deductionOf,
        kaution,
        discountPercent,
        discountAmount,
        ...kosten
      }) => ({
        position,
        description,
        detail,
        itemNumber,
        quantity,
        unit,
        unitPrice,
        unitPriceExact,
        taxRate,
        net,
        discount: discountFromColumns(discountPercent, discountAmount),
        ...arbeitskostenFelder(kosten),
        heading,
        textAfter: textAfter ?? "",
        subtotalAfter,
        hidePrice,
        articleId,
        deductionOf,
        kaution: kaution ?? false,
      }),
    ),
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
    lockedAt: invoice.lockedAt?.toISOString() ?? null,
    payments,
  };
}
