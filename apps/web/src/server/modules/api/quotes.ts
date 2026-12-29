import { ohneEuKunde } from "../../../lib/eu-kunde.ts";
import { arbeitskostenFelder, discountFromColumns, mitFestemSatz } from "@haben/core";
import type { z } from "zod";
import { kontaktReferenzen, referenzWerte } from "../../../lib/referenzen.ts";
import { db } from "../../db/index.ts";
import {
  angebotsangaben,
  confirmedQuantities,
  createQuoteDraft,
  deleteQuoteDraft,
  draftChangedSince,
  findQuoteIdByReference,
  getQuote,
  listQuotes,
  newQuoteDefaults,
  quoteDraftInputOf,
  quoteDraftSchema,
  updateQuoteDraft,
  withDraftVersion,
} from "../rechnungen/index.ts";
import { getContact } from "../stammdaten/index.ts";
import { isUniqueViolation } from "../../errors.ts";
import { repeatWhenDraftChanged } from "./draft-changed.ts";
import { fail, issuesOnlyAt, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { contactProblem } from "./invoices.ts";
import { kundenSteuer } from "./kontakt-steuer.ts";
import { vorgabenNachKundenwechsel, gewaehlt } from "./kontakt-vorgaben.ts";
import { angabenAus, angebotsangabenOut, mitArtikelstand } from "./openbuch/belegangaben.ts";
import { mitNeuenEinheiten } from "./openbuch/einheiten.ts";
import { ordneBelege } from "./openbuch/listen.ts";
import { deliveryAddressOf } from "./schemas.ts";
import { quoteDraftCreateSchema, quoteDraftPatchSchema, quoteQuerySchema, type quoteSchema, type quoteSummarySchema } from "./quotes-schemas.ts";

/*
 * Angebote über die REST-API (#297): alle lesen, Entwürfe anlegen, ändern und löschen. Festschreiben und die Antwort des
 * Kunden haben ein eigenes Recht (openbuch/angebote.ts); versendet wird in Haben, auf das `url` in jeder Antwort zeigt.
 */

type ListRow = Awaited<ReturnType<typeof listQuotes>>[number];
type Detail = NonNullable<Awaited<ReturnType<typeof getQuote>>>;

export const QUOTE_NOT_FOUND = "Angebot nicht gefunden.";
const LOCKED = "Das Angebot ist festgeschrieben und kann über die API nicht geändert oder gelöscht werden.";

function summaryOut(row: ListRow, baseUrl: string): z.output<typeof quoteSummarySchema> {
  return {
    id: row.id,
    status: row.status,
    listStatus: row.listStatus,
    number: row.number,
    contactId: row.contactId,
    customer: row.customer,
    issueDate: row.issueDate,
    validUntil: row.validUntil,
    net: row.net,
    gross: row.gross,
    currency: row.currency,
    decision: row.decision,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoiceNumber,
    url: `${baseUrl}/angebote/${row.id}`,
  };
}

function quoteOut(
  row: ListRow,
  { quote, lines, choices, angaben }: Detail & { angaben: Awaited<ReturnType<typeof angebotsangaben>> },
  confirmed: Map<number, number>,
  baseUrl: string,
): z.output<typeof quoteSchema> {
  return {
    ...summaryOut(row, baseUrl),
    ...angebotsangabenOut(angaben),
    externalSource: quote.externalSource,
    externalId: quote.externalId,
    kundenart: quote.buyer?.kundenart ?? null,
    contactPersonId: quote.contactPersonId,
    letterheadProfileId: quote.letterheadProfileId,
    discount: discountFromColumns(quote.discountPercent, quote.discountAmount),
    serviceFrom: quote.serviceFrom,
    serviceTo: quote.serviceTo,
    intro: quote.intro,
    note: quote.note,
    ...referenzWerte(quote),
    deliveryAddress: deliveryAddressOf(quote),
    language: quote.language,
    currency: quote.currency,
    taxTreatment: quote.taxTreatment,
    exemptionReason: quote.exemptionReason,
    taxDetails: quote.taxDetails,
    priceMode: quote.priceMode,
    recurrence: quote.recurrence,
    minTermMonths: quote.minTermMonths,
    noticePeriod: quote.noticePeriod,
    tax: quote.tax,
    decidedAt: quote.decidedAt?.toISOString() ?? null,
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
        kind,
        recurring,
        articleId,
        heading,
        textAfter,
        subtotalAfter,
        hidePrice,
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
        kind,
        recurring: recurring ?? false,
        articleId,
        ...arbeitskostenFelder(kosten),
        heading,
        textAfter: textAfter ?? "",
        subtotalAfter,
        hidePrice,
        confirmed: confirmed.get(position) ?? 0,
      }),
    ),
    choices,
    createdAt: quote.createdAt.toISOString(),
    updatedAt: quote.updatedAt.toISOString(),
    lockedAt: quote.lockedAt?.toISOString() ?? null,
  };
}

/** Das Angebot, wie GET /angebote/{id} es liefert */
export async function respondWith(id: string, request: ApiRequest, status = 200, headers: Record<string, string> = {}): Promise<ApiResult> {
  const [detail, [row], angaben] = await Promise.all([getQuote(id), listQuotes(request.today, id), angebotsangaben(db, id)]);
  if (!detail || !row) return notFound(QUOTE_NOT_FOUND);
  return ok(quoteOut(row, { ...detail, angaben }, await confirmedQuantities(id), request.baseUrl), status, headers);
}

export async function listQuotesHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(quoteQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { status, limit, offset } = query.data;
  // Zod nimmt die UUID auch in Großbuchstaben an, Postgres liefert sie klein; Pfad-IDs schreibt der Router ebenso klein
  const contactId = query.data.contactId?.toLowerCase();
  const gefunden = (await listQuotes(request.today)).filter((row) => (!status || row.status === status) && (!contactId || row.contactId === contactId));
  const rows = await ordneBelege("angebot", gefunden, query.data, (row) => ({ ...row, date: row.issueDate, dueDate: row.validUntil, name: row.customer }));
  return ok({ data: rows.slice(offset, offset + limit).map((row) => summaryOut(row, request.baseUrl)), total: rows.length, limit, offset });
}

export async function getQuoteHandler(request: ApiRequest): Promise<ApiResult> {
  return respondWith(request.params.id!, request);
}

/**
 * Neuer Entwurf mit den Vorgaben der Oberfläche: gültig ab dem Angebotsdatum so lange wie ein neues Angebot in Haben,
 * Standard-Textbausteine, Steuer des Kunden oder aus den Firmendaten, Sprache, Bestellung und Vertrag des Kunden; die Standardanhänge hängt createQuoteDraft an.
 * Eine optionale externe Referenz macht Wiederholungen nach einem Verbindungsabbruch sicher.
 */
export const createQuoteHandler = mitNeuenEinheiten(createQuote);

async function createQuote(request: ApiRequest): Promise<ApiResult> {
  const shape = validate(quoteDraftCreateSchema, request.body);
  if ("failure" in shape) return shape.failure;
  const { externalSource, externalId } = shape.data;
  const reference = request.reference ?? (externalSource !== undefined && externalId !== undefined ? { externalSource, externalId } : undefined);
  const existing = reference && (await findQuoteIdByReference(reference));
  if (existing) return respondWith(existing, request, 200, { Location: `/api/v1/angebote/${existing}` });
  const problem = await contactProblem(shape.data.contactId);
  if (problem) return problem;
  const contact = shape.data.contactId ? (await getContact(shape.data.contactId))?.contact : undefined;
  const defaults = await newQuoteDefaults(shape.data.issueDate ?? request.today, contact?.letterheadProfileId);
  const steuer = await kundenSteuer(contact, request.body);
  const angaben = await angabenAus(shape.data);
  if ("failure" in angaben) return angaben.failure;
  const positionen = await mitArtikelstand(shape.data.lines, shape.data.language ?? contact?.language ?? "de");
  if ("failure" in positionen) return positionen.failure;
  const merged = {
    ...defaults,
    ...(contact ? { language: contact.language, ...kontaktReferenzen(contact) } : {}),
    ...steuer,
    ...(request.body as Record<string, unknown>),
    ...positionen,
    extras: angaben.extras,
  };
  const input = validate(quoteDraftSchema, merged);
  if ("failure" in input) return input.failure;
  if (steuer) input.data.lines = mitFestemSatz(input.data.lines, input.data.taxTreatment);
  try {
    const quote = await createQuoteDraft(request.actor, input.data, reference);
    return respondWith(quote.id, request, 201, { Location: `/api/v1/angebote/${quote.id}` });
  } catch (error) {
    // Der eindeutige Index entscheidet bei gleichzeitigen Anforderungen für dieselbe Referenz.
    if (!reference || !isUniqueViolation(error, "quotes_external_ref")) throw error;
    const winner = await findQuoteIdByReference(reference);
    if (!winner) throw error;
    return respondWith(winner, request, 200, { Location: `/api/v1/angebote/${winner}` });
  }
}

/** Setzt nur Haben; die API nimmt sie nicht an */
const UI_ONLY_FIELDS = ["discount", "paymentPlan"];

/**
 * Prüft den Entwurf nach einem PATCH. Scheitert er allein an Gesamtrabatt oder Zahlungsplan aus Haben, etwa weil die neuen
 * Positionen weniger ergeben, kann der Client das nicht beheben: ein Konflikt mit dem gespeicherten Stand (409), keine
 * ungültige Eingabe (400).
 */
function validatePatched(merged: Record<string, unknown>, genannt: Record<string, unknown>) {
  const input = validate(quoteDraftSchema, merged);
  // Nennt der Aufruf den Rabatt selbst, ist er eine falsche Eingabe wie jede andere
  if (!("failure" in input) || "discount" in genannt) return input;
  const uiOnly = issuesOnlyAt(input.failure, UI_ONLY_FIELDS);
  if (!uiOnly) return input;
  const reasons = uiOnly.map((issue) => issue.message).join("; ");
  return {
    failure: fail("conflict", `Gesamtrabatt oder Zahlungsplan passen nicht zu den Positionen (${reasons}); sie lassen sich nur in Haben ändern.`, {
      issues: uiOnly,
    }),
  };
}

/** Ändert nur die genannten Felder eines Entwurfs; lines ersetzt alle Positionen, Gesamtrabatt und Zahlungsplan bleiben */
export const updateQuoteHandler = mitNeuenEinheiten(repeatWhenDraftChanged(updateQuote));

async function updateQuote(request: ApiRequest): Promise<ApiResult | null> {
  const shape = validate(quoteDraftPatchSchema, request.body);
  if ("failure" in shape) return shape.failure;
  const { version, result: found } = await withDraftVersion("angebot", request.params.id!, () => getQuote(request.params.id!));
  if (!found || !version) return notFound(QUOTE_NOT_FOUND);
  const { quote, lines } = found;
  if (quote.status !== "draft") return fail("conflict", LOCKED);
  const body = { ...(request.body as Record<string, unknown>) };
  // Zod nimmt die UUID auch in Großbuchstaben an, Postgres liefert sie klein; so ist derselbe Kunde kein Wechsel
  if (typeof body.contactId === "string") body.contactId = body.contactId.toLowerCase();
  const neuerKunde = "contactId" in body && body.contactId !== quote.contactId;
  const vomKunden = neuerKunde ? await vorgabenNachKundenwechsel("angebot", quote, body.contactId as string | null) : {};
  const angaben = await angabenAus(shape.data);
  if ("failure" in angaben) return angaben.failure;
  const positionen = shape.data.lines ? await mitArtikelstand(shape.data.lines, shape.data.language ?? quote.language) : null;
  if (positionen && "failure" in positionen) return positionen.failure;
  const merged = { ...quoteDraftInputOf(quote, lines), ...vomKunden, ...body, ...positionen, extras: angaben.extras };
  // Ein Ansprechpartner gehört zu genau einem Kunden (#424): Wechselt der Kunde, entfällt die Person, die jemand in Haben gewählt hat
  // Ebenso die Bankverbindung (#1887): Ohne Angabe gilt dann die Vorgabe des neuen Kunden (bankverbindungFuerEntwurf)
  // und das Markenprofil (#245, markenprofilFuerEntwurf)
  if (neuerKunde) Object.assign(merged, { contactPersonId: null, bankverbindungId: undefined, letterheadProfileId: undefined, ...gewaehlt(body) });
  // Die Antwort zum Privatkunden im EU-Ausland gilt dem bisherigen Kunden (#3656), wie bei Rechnungen
  if (neuerKunde && !("taxDetails" in body)) merged.taxDetails = ohneEuKunde(quote.taxDetails);
  const input = validatePatched(merged, body);
  if ("failure" in input) return input.failure;
  const problem = await contactProblem(input.data.contactId);
  if (problem) return problem;
  try {
    await updateQuoteDraft(request.actor, quote.id, input.data, version);
  } catch (error) {
    if (await draftChangedSince("angebot", quote.id, version)) return null;
    throw error;
  }
  return respondWith(quote.id, request);
}

export async function deleteQuoteHandler(request: ApiRequest): Promise<ApiResult> {
  const found = await getQuote(request.params.id!);
  if (!found) return notFound(QUOTE_NOT_FOUND);
  if (found.quote.status !== "draft") return fail("conflict", LOCKED);
  await deleteQuoteDraft(request.actor, found.quote.id);
  return noContent();
}
