import { EXPENSE_CATEGORY_KEYS, inCents, TAX_RATES } from "@haben/core";
import { z } from "zod";
import { kleinunternehmerStand } from "../../auswertungen/index.ts";
import { cancelDocument, deleteDocument, documentCancellation, eigenbelegErfassen, getDocument, ohneRechnungSchema } from "../../belege/index.ts";
import { hasScope } from "../../mcp/index.ts";
import { documentPaymentList, einnahmeErfassen, einnahmeSchema } from "../../rechnungen/index.ts";
import { DOCUMENT_NOT_FOUND, documentBody, respondWith } from "../documents.ts";
import { fail, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import { respondCreated } from "../invoices.ts";
import type { ApiRoute } from "../routes.ts";
import { CENTS, isoDate, requestSchemas, responseSchemas } from "../schemas.ts";
import { documentSchema } from "../belege-schemas.ts";

/*
 * Rund um Eingangsbelege, was über Hochladen und Buchen hinausgeht: Zahlungen, Ausgabe ohne Rechnung, Einnahme ohne eigene
 * Rechnung, Löschen und Storno. Es gelten dieselben Prüfungen wie in der Oberfläche.
 */

/** Name auf dem Eigenbeleg unter „Erfasst von“ */
const erfasser = (request: ApiRequest) => `API-Zugang „${request.tokenName}“`;

const paymentSchema = z.object({
  id: z.uuid().describe("Beim Storno des Belegs unter paymentIds nennen (nur via bank)"),
  date: isoDate,
  amount: inCents(z.number().int()).describe(`${CENTS}; bei einer Erstattung negativ`),
  via: z.enum(["bank", "bar"]),
  text: z.string().describe("Gegenpartei des Umsatzes oder Text im Kassenbuch"),
  transactionId: z.uuid().nullable().describe("Bankumsatz, sonst null"),
  cashNumber: z.number().int().nullable().describe("Laufende Nummer im Kassenbuch, sonst null"),
});
z.object({ data: z.array(paymentSchema) }).register(responseSchemas, { id: "DocumentPaymentList" });

const eigen = ohneRechnungSchema.shape;
const ownDocumentSchema = z
  .strictObject({
    documentDate: eigen.datum.describe("Tag der Ausgabe"),
    supplierName: eigen.empfaenger.describe("Wer das Geld bekommen hat"),
    purpose: eigen.wofuer.describe("Wofür"),
    reason: eigen.warum.describe("Warum es keine Rechnung und keine Quittung gibt"),
    gross: eigen.betrag.describe(`${CENTS}; ohne Vorsteuer`),
    category: z.enum(EXPENSE_CATEGORY_KEYS).describe("Ausgabenkategorie, siehe GET /kategorien; nicht privatentnahme, anlage und einfuhrumsatzsteuer"),
    payment: eigen.payment.describe("bank = über das Geschäftskonto, privat = aus eigener Tasche, kasse = bar aus der Kasse"),
    buchen: z
      .boolean()
      .default(false)
      .describe("true: gleich buchen, braucht zusätzlich belege:buchen; geht das nicht, bleibt der Beleg als Entwurf und grund nennt warum"),
  })
  .register(requestSchemas, { id: "OwnDocumentCreate" });
documentSchema
  .extend({ grund: z.string().nullable().describe("Warum nicht gebucht wurde; null = gebucht oder nicht verlangt") })
  .register(responseSchemas, { id: "OwnDocumentCreated" });

const cancelSchema = z
  .strictObject({
    reason: z.string().trim().min(3).max(500).describe("Grund, steht am Storno"),
    paymentIds: z
      .array(z.uuid())
      .max(500)
      .default([])
      .describe("Bankzahlungen aus GET /belege/{id}/zahlungen, die dabei mit aufgehoben werden; ist der Beleg bezahlt, müssen alle genannt sein"),
  })
  .register(requestSchemas, { id: "DocumentCancel" });

const ein = einnahmeSchema.shape;
const incomeSchema = z
  .strictObject({
    kind: z.enum(["einnahme", "minderung"]).default("einnahme").describe("minderung = Erstattung oder Gutschrift an den Kunden"),
    reducesInvoiceId: z.uuid().nullable().default(null).describe("Nur bei minderung: die so erfasste oder übernommene Rechnung, die sie mindert"),
    number: ein.nummer.describe("Eigene Belegnummer; leer = OpenBuch vergibt eine"),
    issueDate: ein.datum,
    serviceDate: ein.leistung.describe("Tag der Leistung, wenn er vom Belegdatum abweicht"),
    contactId: ein.kontaktId.describe("Kunde; null = Sammelkontakt, etwa für Barverkäufe"),
    purpose: ein.wofuer.describe("Wofür das Geld ist"),
    taxTreatment: ein.behandlung.describe("Umsatzsteuer; außer bei regulaer nur Satz 0"),
    exemptionReason: ein.vorschrift.describe("Vorschrift der Befreiung, etwa § 4 Nr. 12 UStG"),
    amounts: z
      .array(
        z.strictObject({
          taxRate: z
            .union(TAX_RATES.map((rate) => z.literal(rate)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>])
            .describe("Basispunkte: 1900 = 19 %"),
          gross: inCents(z.number().int().min(1).max(100_000_000_00)).describe(`${CENTS}, brutto`),
        }),
      )
      .min(1)
      .max(TAX_RATES.length)
      .refine((amounts) => new Set(amounts.map((a) => a.taxRate)).size === amounts.length, "Jeder Steuersatz darf nur einmal vorkommen."),
  })
  .refine((body) => body.reducesInvoiceId === null || body.kind === "minderung", {
    path: ["reducesInvoiceId"],
    message: "Einen Bezug gibt es nur bei einer Minderung.",
  })
  .register(requestSchemas, { id: "IncomeCreate" });

async function payments(request: ApiRequest): Promise<ApiResult> {
  const id = request.params.id!;
  if (!(await getDocument(id))) return notFound(DOCUMENT_NOT_FOUND);
  const data = (await documentPaymentList(id)).map(({ reversed: _reversed, ...payment }) => payment);
  return ok({ data });
}

async function createOwn(request: ApiRequest): Promise<ApiResult> {
  const input = validate(ownDocumentSchema, request.body);
  if ("failure" in input) return input.failure;
  const { documentDate, supplierName, purpose, reason, gross, category, payment, buchen } = input.data;
  if (buchen && !hasScope(request.scopes, "belege:buchen")) return fail("forbidden", "Zum Buchen fehlt diesem Token das Recht „belege:buchen“.");
  const angaben = ohneRechnungSchema.safeParse({
    datum: documentDate,
    empfaenger: supplierName,
    wofuer: purpose,
    warum: reason,
    betrag: gross,
    category,
    payment,
    buchen,
  });
  if (!angaben.success) return fail("unprocessable", angaben.error.issues[0]!.message);
  const { id, grund } = await eigenbelegErfassen(request.actor, erfasser(request), angaben.data);
  const body = await documentBody(id, request);
  return body ? ok({ ...body, grund }, 201, { Location: `/api/v1/belege/${id}` }) : notFound(DOCUMENT_NOT_FOUND);
}

async function remove(request: ApiRequest): Promise<ApiResult> {
  const id = request.params.id!;
  const found = await getDocument(id);
  if (!found) return notFound(DOCUMENT_NOT_FOUND);
  if (found.document.lockedAt) return fail("conflict", "Der Beleg ist gebucht und bleibt (§ 147 AO). Storniere ihn über POST /belege/{id}/storno.");
  await deleteDocument(request.actor, id);
  return noContent();
}

async function cancel(request: ApiRequest): Promise<ApiResult> {
  const input = validate(cancelSchema, request.body);
  if ("failure" in input) return input.failure;
  const id = request.params.id!;
  const found = await getDocument(id);
  if (!found) return notFound(DOCUMENT_NOT_FOUND);
  if (!found.document.lockedAt) return fail("conflict", "Der Beleg ist noch nicht gebucht. Einen offenen Beleg löschst du.");
  // Wiederholt nach einer abgerissenen Antwort: Der Storno steht schon, es entsteht kein zweiter
  if ((await documentCancellation(id)).cancellation) return respondWith(id, request);
  const allocationIds = input.data.paymentIds.map((payment) => payment.toLowerCase());
  await cancelDocument(request.actor, id, { reason: input.data.reason, allocationIds }, request.today);
  return respondWith(id, request);
}

async function createIncome(request: ApiRequest): Promise<ApiResult> {
  const input = validate(incomeSchema, request.body);
  if ("failure" in input) return input.failure;
  const { kind, reducesInvoiceId, number, issueDate, serviceDate, contactId, purpose, taxTreatment, exemptionReason, amounts } = input.data;
  const { id } = await einnahmeErfassen(
    request.actor,
    erfasser(request),
    {
      art: kind,
      bezugId: reducesInvoiceId,
      nummer: number,
      datum: issueDate,
      leistung: serviceDate,
      kontaktId: contactId,
      wofuer: purpose,
      behandlung: taxTreatment,
      vorschrift: exemptionReason,
      betraege: amounts.map(({ taxRate, gross }) => ({ satz: taxRate, brutto: gross })) as z.input<typeof einnahmeSchema>["betraege"],
    },
    null,
    kleinunternehmerStand,
  );
  return respondCreated(id, request);
}

const tag = "Belege" as const;

export const BELEG_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/belege/{id}/zahlungen",
    scope: "belege:lesen",
    tag,
    summary: "Zahlungen eines Belegs",
    description: "Zugeordnete Bankumsätze und Zeilen im Kassenbuch, die noch gelten. Privat Bezahltes hat keine Zahlung, es ist mit dem Buchen erledigt.",
    responses: { 200: { schema: "DocumentPaymentList", description: "Zahlungen nach Datum" } },
    handler: payments,
  },
  {
    method: "POST",
    path: "/belege/eigenbeleg",
    scope: "belege:anlegen",
    tag,
    summary: "Ausgabe ohne Rechnung erfassen",
    description:
      "OpenBuch schreibt aus den Angaben einen Eigenbeleg als PDF, damit keine Buchung ohne Beleg bleibt (GoBD Rz. 61). Ohne Rechnung gibt es keinen Vorsteuerabzug (§ 15 Abs. 1 Satz 1 Nr. 1 UStG).",
    requestBody: "OwnDocumentCreate",
    responses: { 201: { schema: "OwnDocumentCreated", description: "Angelegt, mit buchen auch gebucht" } },
    errors: { 422: "Datum in der Zukunft, eine Kategorie, die eine Rechnung braucht, oder derselbe Eigenbeleg noch einmal" },
    handler: createOwn,
  },
  {
    method: "DELETE",
    path: "/belege/{id}",
    scope: "belege:stornieren",
    tag,
    summary: "Ungebuchten Beleg löschen",
    description: "Löscht den Beleg samt seiner Datei. Was gelöscht wurde, steht im Änderungsprotokoll.",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    errors: { 409: "Der Beleg ist gebucht", 422: "Die Datei gehört zu einer Vorlage" },
    handler: remove,
  },
  {
    method: "POST",
    path: "/belege/{id}/storno",
    scope: "belege:stornieren",
    tag,
    summary: "Gebuchten Beleg stornieren",
    description:
      "Bucht die Belegbuchung mit vertauschten Seiten zurück: im noch offenen Zeitraum des Belegs, sonst am Tag des Stornos (§ 17 Abs. 1 UStG). Der Beleg bleibt gespeichert. " +
      "Idempotent: Ein stornierter Beleg kommt unverändert zurück.",
    requestBody: "DocumentCancel",
    responses: { 200: { schema: "Document", description: "Der stornierte Beleg" } },
    errors: {
      409: "Der Beleg ist noch nicht gebucht",
      422: "Zahlungen nicht oder nicht mehr richtig genannt, das Jahr ist abgeschlossen, oder eine Anlage hängt daran",
    },
    handler: cancel,
  },
  {
    method: "POST",
    path: "/einnahmen",
    scope: "einnahmen:buchen",
    tag: "Rechnungen",
    summary: "Einnahme ohne eigene Rechnung buchen",
    description:
      "Für Einnahmen, zu denen es keine Rechnung aus OpenBuch gibt, und für ihre Minderung. Bucht sofort: Forderung, Umsatzsteuer und Voranmeldung wie bei einer Rechnung; dazu entsteht ein Eigenbeleg als PDF. " +
      "Die Einnahme steht danach unter /rechnungen. Schick den Kopf Idempotency-Key mit, dann bucht eine Wiederholung nicht doppelt.",
    requestBody: "IncomeCreate",
    responses: { 201: { schema: "Invoice", description: "Gebucht; Location führt zur Einnahme" } },
    errors: {
      422: "Datum in der Zukunft, Nummer schon vergeben, Satz passt nicht zur Behandlung, oder eine Rückfrage zur Kleinunternehmergrenze, die nur ein Mensch bestätigen kann",
    },
    handler: createIncome,
  },
];
