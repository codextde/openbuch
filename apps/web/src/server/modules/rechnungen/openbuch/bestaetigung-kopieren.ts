import { exactField, istOss } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { heutigerKontakt } from "../../../db/openbuch/kontakte.ts";
import { uebernommenesMarkenprofil } from "../beleg-markenprofil.ts";
import { OrderConfirmationError } from "../order-confirmations.ts";

/*
 * Auftragsbestätigung kopieren: Eine Bestätigung kennt keinen Entwurf, die Kopie füllt deshalb das Formular der direkten vor.
 * Ein Angebot, die Leistungszeit und die Bestellnummer gehören zum alten Auftrag; Einleitung und Hinweis nennen im Beleg schon
 * dessen Nummer, deshalb gelten die Standardtexte.
 */
export async function bestaetigungsvorlage(id: string) {
  const table = schema.orderConfirmations;
  const [row] = await db
    .select({ number: table.number, document: table.document, contactId: heutigerKontakt(table.id, table.contactId) })
    .from(table)
    .where(eq(table.id, id));
  if (!row) throw new OrderConfirmationError("Auftragsbestätigung nicht gefunden.");
  const {
    currency = "EUR",
    taxTreatment = "regulaer",
    taxDetails = null,
    exemptionReason = "",
    priceMode = "netto",
    discount = null,
    paymentTerm,
    title = null,
    dateKind,
    lines,
  } = row.document;
  if (currency !== "EUR") throw new OrderConfirmationError("Eine Auftragsbestätigung in fremder Währung entsteht aus dem Angebot. Kopiere das Angebot.");
  if (istOss(taxTreatment))
    throw new OrderConfirmationError("Eine Auftragsbestätigung mit der Umsatzsteuer eines anderen EU-Lands entsteht aus dem Angebot. Kopiere das Angebot.");
  return {
    number: row.number,
    contactId: row.contactId,
    priceMode,
    discount,
    paymentTerm,
    title,
    // undefined = gibt es nicht mehr, dann gilt das des Kunden
    letterheadProfileId: await uebernommenesMarkenprofil(db, { letterheadProfileId: null, seller: row.document.seller }),
    dateKind: dateKind === "lieferung" ? dateKind : null,
    // Regulär oder Kleinunternehmer richtet sich nach der Firma heute
    steuer: taxTreatment === "regulaer" || taxTreatment === "kleinunternehmer" ? null : { taxTreatment, taxDetails, exemptionReason },
    lines: lines.map((line) => ({
      description: line.description,
      detail: line.detail ?? "",
      itemNumber: line.itemNumber ?? "",
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      ...exactField(line),
      taxRate: line.taxRate,
      discount: line.discount ?? null,
      arbeitskosten: line.arbeitskosten ?? false,
      arbeitsanteil: line.arbeitsanteil ?? null,
      heading: line.heading ?? "",
      textAfter: line.textAfter ?? "",
      subtotalAfter: line.subtotalAfter ?? false,
      hidePrice: line.hidePrice ?? false,
      ...(line.articleId ? { articleId: line.articleId } : {}),
    })),
  };
}
export type Bestaetigungsvorlage = Awaited<ReturnType<typeof bestaetigungsvorlage>>;
