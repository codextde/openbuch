import { formatQuantityWithUnit } from "@haben/core";
import { invoiceFilename } from "@haben/dokumente";
import { z } from "zod";
import { LIEFERSCHEINE_JE_RECHNUNG } from "../../../../lib/lieferscheine-abrechnen.ts";
import { quellePasst } from "../../../../lib/token-quelle.ts";
import { invoiceXml } from "../../../erzeugtes-pdf.ts";
import { UserError } from "../../../errors.ts";
import { deliverSoon } from "../../ablage/index.ts";
import { kleinunternehmerStand } from "../../auswertungen/index.ts";
import {
  cancelInvoice,
  type CorrectionSelection,
  createCorrection,
  deleteDraft,
  deliveryNotesToInvoice,
  finalizeInvoice,
  finalizeIssues,
  getInvoice,
  type Invoice,
} from "../../rechnungen/index.ts";
import { hasScope } from "../../mcp/index.ts";
import { fail, fileResult, notFound, validate, type ApiRequest, type ApiResult, type Issue } from "../http.ts";
import { INVOICE_NOT_FOUND, respondCreated } from "../invoices.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas } from "../schemas.ts";

/*
 * Storno und Korrektur festgeschriebener Rechnungen, ihr XML und die Rechnung aus Lieferscheinen. Storno und Korrektur
 * buchen eine Gegenbuchung und lassen sich nicht zurücknehmen; sie haben deshalb ein eigenes Recht, das wie das
 * Festschreiben an die Quelle des Tokens gebunden ist.
 */

const XML = "application/xml";

const cancelSchema = z.strictObject({}).register(requestSchemas, { id: "InvoiceCancel" });

const correctionSchema = z
  .strictObject({
    positions: z
      .array(z.number().int().min(1).max(500))
      .min(1)
      .max(500)
      .optional()
      .describe("Nummern der Positionen, die die Korrektur ganz zurücknimmt; ohne Angabe alle"),
    quantities: z
      .array(z.strictObject({ position: z.number().int().min(1).max(500), quantity: z.number().int().min(1).describe("Menge in Tausendsteln wie in lines") }))
      .min(1)
      .max(500)
      .optional()
      .describe("Statt positions: je Position die Menge, die die Korrektur zurücknimmt, etwa zwei von fünf Stück"),
    rest: z.boolean().default(false).describe("Nur Schlussrechnung: der ganze noch offene Restbetrag statt einzelner Positionen"),
    festschreiben: z.boolean().default(false).describe("true: gleich festschreiben und buchen; false: Entwurf, den du in OpenBuch prüfst und änderst"),
  })
  .refine((body) => [body.rest, body.positions, body.quantities].filter(Boolean).length <= 1, {
    path: ["rest"],
    message: "Nenne nur eines: positions, quantities oder rest.",
  })
  .register(requestSchemas, { id: "InvoiceCorrectionCreate" });

const fromNotesSchema = z
  .strictObject({
    deliveryNoteIds: z
      .array(z.uuid())
      .min(1)
      .max(LIEFERSCHEINE_JE_RECHNUNG)
      .describe("Festgeschriebene Lieferscheine eines Kunden, die noch nicht berechnet sind"),
  })
  .register(requestSchemas, { id: "InvoiceFromDeliveryNotes" });

const ohneFeld = (messages: string[]): Issue[] => messages.map((message) => ({ path: "", message }));

type Gefunden = NonNullable<Awaited<ReturnType<typeof getInvoice>>>;

/** Die festgeschriebene Rechnung, an die das Token darf, oder die Absage */
async function rechnungDerQuelle(request: ApiRequest): Promise<{ found: Gefunden } | { failure: ApiResult }> {
  if (!request.finalizeSource) return { failure: fail("forbidden", "Diesem Token ist keine Quelle zugeordnet.") };
  const found = await getInvoice(request.params.id!);
  if (!found) return { failure: notFound(INVOICE_NOT_FOUND) };
  if (!quellePasst(request.finalizeSource, found.invoice.externalSource)) {
    const woher = found.invoice.externalSource ? `kommt aus „${found.invoice.externalSource}“` : "ist in OpenBuch angelegt";
    return { failure: fail("forbidden", `Dieses Token darf nur Rechnungen der Quelle „${request.finalizeSource}“ stornieren, diese ${woher}.`) };
  }
  if (found.invoice.status === "draft") return { failure: fail("conflict", "Die Rechnung ist ein Entwurf. Einen Entwurf änderst oder löschst du.") };
  if (found.invoice.kind !== "rechnung") return { failure: fail("conflict", "Storno und Korrektur gibt es nur zu einer Rechnung.") };
  return { found };
}

const stornoVon = ({ correctedBy }: Gefunden) => correctedBy.find((c) => c.kind === "storno" && c.status === "final");

async function cancel(request: ApiRequest): Promise<ApiResult> {
  const input = validate(cancelSchema, request.body ?? {});
  if ("failure" in input) return input.failure;
  const rechnung = await rechnungDerQuelle(request);
  if ("failure" in rechnung) return rechnung.failure;
  const schon = stornoVon(rechnung.found);
  if (schon) return respondStorno(schon.id, request, 200);
  const { id } = rechnung.found.invoice;
  const storno = await cancelInvoice(request.actor, id, request.today).catch(async (error: unknown) => {
    // Ein gleichzeitiger Aufruf war schneller: Sein Storno ist das Ergebnis auch dieses Aufrufs
    const jetzt = await getInvoice(id);
    const anderes = jetzt && stornoVon(jetzt);
    if (anderes) return anderes;
    throw error;
  });
  deliverSoon();
  return respondStorno(storno.id, request, 201);
}

/** Antwort wie nach dem Anlegen; ein Storno, das es schon gab, mit 200 */
async function respondStorno(id: string, request: ApiRequest, status: 200 | 201): Promise<ApiResult> {
  const result = await respondCreated(id, request);
  return result instanceof Response ? result : { ...result, status: result.status === 201 ? status : result.status };
}

/** Schreibt den Korrekturentwurf fest; geht das nicht, egal warum, verschwindet der Entwurf wieder */
export async function korrekturFestschreiben(actor: string, draft: Invoice): Promise<ApiResult | null> {
  try {
    const issues = await finalizeIssues(draft.id);
    if (issues.length === 0) {
      await finalizeInvoice(actor, draft.id, kleinunternehmerStand);
      return null;
    }
    await deleteDraft(actor, draft.id);
    return fail("unprocessable", `Nichts festgeschrieben: ${issues.join(", ")}.`, { issues: ohneFeld(issues) });
  } catch (error) {
    // Schon gebucht, und erst danach ging etwas schief: Die Korrektur steht, also ist sie die Antwort
    if ((await getInvoice(draft.id))?.invoice.status === "final") return null;
    // Bleibt der Entwurf doch liegen, zählt der erste Fehler
    await deleteDraft(actor, draft.id).catch((folge: unknown) => console.error("Korrekturentwurf nicht gelöscht", folge));
    if (!(error instanceof UserError)) throw error;
    return fail("unprocessable", `Nichts festgeschrieben: ${error.message}`);
  }
}

const mengeMitEinheit = ({ quantity, unit }: Gefunden["lines"][number]) => formatQuantityWithUnit(Math.abs(quantity), unit);

/** Auswahl nach Positionsnummern; undefined = alle Positionen ganz */
function korrekturAuswahl(
  { positions, quantities, rest }: z.output<typeof correctionSchema>,
  lines: Gefunden["lines"],
): CorrectionSelection | { failure: ApiResult } | undefined {
  if (rest) return { kind: "rest" };
  const genannt = positions?.map((position) => ({ position, quantity: null })) ?? quantities;
  if (!genannt) return undefined;
  const feld = positions ? "positions" : "quantities";
  const abgelehnt = (message: string) => ({ failure: fail("unprocessable", message, { issues: [{ path: feld, message }] }) });
  const mengen = genannt.map(({ position, quantity }) => ({ position, quantity, line: lines.find((l) => l.position === position && !l.deductionOf) }));
  const fehlt = mengen.find(({ line }) => !line);
  if (fehlt) return abgelehnt(`Die Rechnung hat die Position ${fehlt.position} nicht oder sie ist ein abgezogener Abschlag.`);
  const zuViel = mengen.find(({ quantity, line }) => quantity !== null && quantity > Math.abs(line!.quantity));
  if (zuViel) return abgelehnt(`Position ${zuViel.position}: Berechnet sind ${mengeMitEinheit(zuViel.line!)}, mehr lässt sich nicht zurücknehmen.`);
  if (positions) return { kind: "positionen", lineIds: mengen.map(({ line }) => line!.id) };
  return { kind: "mengen", mengen: mengen.map(({ line, quantity }) => ({ lineId: line!.id, quantity: quantity! })) };
}

async function correct(request: ApiRequest): Promise<ApiResult> {
  const input = validate(correctionSchema, request.body ?? {});
  if ("failure" in input) return input.failure;
  const rechnung = await rechnungDerQuelle(request);
  if ("failure" in rechnung) return rechnung.failure;
  const { invoice, lines } = rechnung.found;
  const { festschreiben } = input.data;
  const auswahl = korrekturAuswahl(input.data, lines);
  if (auswahl && "failure" in auswahl) return auswahl.failure;
  const draft = await createCorrection(request.actor, invoice.id, request.today, auswahl);
  const absage = festschreiben ? await korrekturFestschreiben(request.actor, draft) : null;
  if (absage) return absage;
  if (festschreiben) deliverSoon();
  return respondCreated(draft.id, request);
}

async function fromDeliveryNotes(request: ApiRequest): Promise<ApiResult> {
  const input = validate(fromNotesSchema, request.body);
  if ("failure" in input) return input.failure;
  // Der Entwurf zeigt Kunde, Positionen und Preise der Lieferscheine; anlegen darf ihn darum nur, wer sie lesen darf
  if (!hasScope(request.scopes, "lieferscheine:lesen")) return fail("forbidden", "Dafür fehlt diesem Token auch das Recht „lieferscheine:lesen“.");
  const invoice = await deliveryNotesToInvoice(
    request.actor,
    input.data.deliveryNoteIds.map((id) => id.toLowerCase()),
    request.today,
  );
  return respondCreated(invoice.id, request);
}

async function xml(request: ApiRequest): Promise<ApiResult> {
  const found = await getInvoice(request.params.id!);
  if (!found) return notFound(INVOICE_NOT_FOUND);
  const { invoice } = found;
  if (invoice.status === "draft") return fail("conflict", "Die Rechnung ist ein Entwurf; das XML entsteht beim Festschreiben.");
  const datei = await invoiceXml(invoice);
  if (!datei || !invoice.number) return notFound("Zu dieser Rechnung ist kein XML gespeichert.");
  return fileResult(new Uint8Array(datei), XML, invoiceFilename({ ...invoice, number: invoice.number }, "xml"));
}

const tag = "Rechnungen" as const;
const scope = "rechnungen:stornieren" as const;
const NUR_QUELLE = "Dem Token fehlt das Recht rechnungen:stornieren, oder die Rechnung kommt aus einer anderen Quelle";

export const RECHNUNG_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/rechnungen/{id}/xml",
    scope: "rechnungen:lesen",
    tag,
    summary: "E-Rechnung als XML",
    description:
      "Das XML nach EN 16931, das OpenBuch beim Festschreiben gespeichert hat: die XRechnung selbst oder bei ZUGFeRD der Teil, der auch im PDF steckt. Bei einer ohne PDF übernommenen Rechnung die unveränderte Originaldatei. Auch zu Storno und Korrektur.",
    responses: { 200: { schema: null, mediaType: XML, description: "Das XML" } },
    errors: { 409: "Die Rechnung ist ein Entwurf" },
    handler: xml,
  },
  {
    method: "POST",
    path: "/rechnungen/aus-lieferscheinen",
    scope: "rechnungen:entwuerfe",
    tag,
    summary: "Rechnungsentwurf aus Lieferscheinen",
    description:
      "Ein Entwurf über festgeschriebene Lieferscheine eines Kunden: Preise und Steuer aus der Auftragsbestätigung, bei freien Lieferscheinen aus den Artikeln. " +
      "Was schon auf einer Rechnung steht, wird nicht noch einmal berechnet. Den Entwurf bearbeitest du in OpenBuch. Braucht zusätzlich lieferscheine:lesen.",
    requestBody: "InvoiceFromDeliveryNotes",
    responses: { 201: { schema: "Invoice", description: "Entwurf angelegt; Location führt zur Rechnung" } },
    errors: {
      403: "Dem Token fehlt rechnungen:entwuerfe oder lieferscheine:lesen",
      422: "Verschiedene Kunden, ein Entwurf, storniert oder schon berechnet, oder zusammen zu viele Positionen",
    },
    handler: fromDeliveryNotes,
  },
  {
    method: "POST",
    path: "/rechnungen/{id}/storno",
    scope,
    tag,
    summary: "Rechnung stornieren",
    description:
      "Schreibt eine Stornorechnung mit eigener Nummer und Gegenbuchung fest, auch für schon festgeschriebene Korrekturen. Nur für Rechnungen der Quelle, die am Token steht. " +
      "Idempotent: Ist die Rechnung schon storniert, kommt das vorhandene Storno mit 200. Zurücknehmen lässt sich ein Storno nicht; versendet wird nichts.",
    requestBody: "InvoiceCancel",
    responses: {
      201: { schema: "Invoice", description: "Die Stornorechnung" },
      200: { schema: "Invoice", description: "Schon storniert; die vorhandene Stornorechnung" },
    },
    errors: {
      403: NUR_QUELLE,
      409: "Entwurf, Storno oder Korrektur statt einer Rechnung",
      422: "Teilweise ausgebucht, mit einer Korrektur verrechnet oder in einer Schlussrechnung abgezogen",
    },
    handler: cancel,
  },
  {
    method: "POST",
    path: "/rechnungen/{id}/korrektur",
    scope,
    tag,
    summary: "Rechnungskorrektur anlegen",
    description:
      "Nimmt Positionen einer festgeschriebenen Rechnung zurück: ganz (positions, ohne Angabe alle) oder einen Teil der Menge (quantities). " +
      "Frühere Korrekturen zählen mit, auch die aus der App; die letzte nimmt auf den Cent den Rest der Position. " +
      "Ohne festschreiben entsteht ein Entwurf, den du in OpenBuch prüfst; " +
      "mit festschreiben entstehen sofort Nummer, PDF, E-Rechnung und Buchung. Nicht idempotent: Schick mit festschreiben den Kopf Idempotency-Key mit, dann bucht eine Wiederholung nicht doppelt.",
    requestBody: "InvoiceCorrectionCreate",
    responses: { 201: { schema: "Invoice", description: "Die Korrektur als Entwurf oder festgeschrieben" } },
    errors: {
      403: NUR_QUELLE,
      409: "Entwurf, Storno oder Korrektur statt einer Rechnung",
      422: "Schon storniert, mit Kaution, unbekannte Position, mehr als die berechnete oder nach früheren Korrekturen noch offene Menge, oder die Korrekturen lägen zusammen über der Rechnung; es entsteht nichts",
    },
    handler: correct,
  },
];
