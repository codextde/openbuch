import { PRICE_MODES } from "@haben/core";
import { z } from "zod";
import { KORREKTUR_STEUERFAELLE } from "../../../../openbuch/rechnungen/korrektur-steuerfaelle.ts";
import { ALLE_QUELLEN } from "../../../../lib/token-quelle.ts";
import { deliverSoon } from "../../ablage/index.ts";
import { freieKorrekturAnlegen, freieKorrekturSchema, getInvoice } from "../../rechnungen/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { fail, notFound, validate, type ApiRequest, type ApiResult } from "../http.ts";
import { contactProblem, INVOICE_NOT_FOUND, respondCreated } from "../invoices.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas } from "../schemas.ts";
import { korrekturFestschreiben } from "./rechnungen.ts";

/*
 * Rechnungskorrektur ohne Rechnung in den Büchern über die REST-API: dieselben Regeln wie das Formular (rechnungen/openbuch/
 * freie-korrektur.ts). Sie gehört zu keiner Quelle; festschreiben darf sie darum nur ein Token, dessen Rechte für alle gelten.
 */

const felder = freieKorrekturSchema.shape;

const freieKorrekturBody = z
  .strictObject({
    contactId: felder.contactId.describe("Kunde, dem du gutschreibst"),
    issueDate: z.iso.date().optional().describe("Datum der Korrektur; ohne Angabe heute"),
    serviceFrom: felder.serviceFrom.default(null).describe("Zeitraum der Leistungen, von. Er oder concerns ist beim Festschreiben Pflicht (§ 31 Abs. 5 UStDV)"),
    serviceTo: felder.serviceTo.default(null).describe("Zeitraum der Leistungen, bis"),
    concerns: felder.concerns.unwrap().default(null).describe("Betroffene Rechnungen, die nicht in OpenBuch stehen, mit Nummer und Datum"),
    taxTreatment: z
      .enum(KORREKTUR_STEUERFAELLE)
      .optional()
      .describe("Steuerfall der betroffenen Leistungen; ohne Angabe regulaer, bei Kleinunternehmern kleinunternehmer"),
    priceMode: z.enum(PRICE_MODES).default("netto").describe("Ob amount netto oder brutto inkl. USt ist"),
    lines: felder.lines.describe("Je Steuersatz mindestens eine Zeile, amount in Cent ohne Minus"),
    reason: felder.reason.unwrap().default(null).describe("Grund, steht im Änderungsprotokoll"),
    reasonPrinted: felder.reasonPrinted.unwrap().default(false).describe("Grund auch auf dem Beleg nennen"),
    festschreiben: z.boolean().default(false).describe("true: gleich festschreiben und buchen, nur mit einem Token für alle Rechnungen; false: Entwurf"),
  })
  .register(requestSchemas, { id: "FreeCorrectionCreate" });

async function anlegen(request: ApiRequest): Promise<ApiResult> {
  const input = validate(freieKorrekturBody, request.body);
  if ("failure" in input) return input.failure;
  const { festschreiben, ...angaben } = input.data;
  if (festschreiben && request.finalizeSource !== ALLE_QUELLEN) {
    return fail("forbidden", "Eine freie Korrektur kommt aus keiner Quelle. Festschreiben darf sie nur ein Token, dessen Rechte für alle Rechnungen gelten.");
  }
  const kontakt = await contactProblem(angaben.contactId);
  if (kontakt) return kontakt;
  const { kleinunternehmer } = await loadCompany();
  // Eine Rechnung aus OpenBuch in concerns lehnt das Modul mit 422 ab: Sie wird an ihr selbst korrigiert
  const { id } = await freieKorrekturAnlegen(request.actor, {
    ...angaben,
    issueDate: angaben.issueDate ?? request.today,
    taxTreatment: angaben.taxTreatment ?? (kleinunternehmer ? "kleinunternehmer" : "regulaer"),
  });
  if (!festschreiben) return respondCreated(id, request);
  const entwurf = await getInvoice(id);
  if (!entwurf) return notFound(INVOICE_NOT_FOUND);
  const absage = await korrekturFestschreiben(request.actor, entwurf.invoice);
  if (absage) return absage;
  deliverSoon();
  return respondCreated(id, request);
}

export const FREIE_KORREKTUR_ROUTES: ApiRoute[] = [
  {
    method: "POST",
    path: "/rechnungen/freie-korrektur",
    scope: "rechnungen:stornieren",
    tag: "Rechnungen",
    summary: "Freie Korrektur anlegen",
    description:
      "Rechnungskorrektur ohne Rechnung in OpenBuch: Jahresbonus, nachträglicher Rabatt oder eine Rechnung aus einem früheren Programm. " +
      "Sie nennt die betroffenen Rechnungen (concerns) oder den Zeitraum. Der Kunde bekommt ein Guthaben; die Umsatzsteuer sinkt erst mit Auszahlung oder Verrechnung. " +
      "Nicht idempotent: Schick mit festschreiben den Kopf Idempotency-Key mit.",
    requestBody: "FreeCorrectionCreate",
    responses: { 201: { schema: "Invoice", description: "Die Korrektur als Entwurf oder festgeschrieben" } },
    errors: {
      403: "Dem Token fehlt das Recht rechnungen:stornieren, oder es darf nicht für alle Rechnungen festschreiben",
      422: "Kein Kunde, eine der Rechnungen steht in OpenBuch, oder weder Rechnungen noch Zeitraum beim Festschreiben; es entsteht nichts",
    },
    handler: anlegen,
  },
];
