import { chosenLines } from "@haben/core";
import { z } from "zod";
import { db } from "../../../db/index.ts";
import {
  deliveryNoteDraftSchema,
  createDeliveryNoteDraft,
  createFreeDeliveryNoteDraft,
  externalReferenceSchema,
  getQuote,
  orderConfirmationsForQuote,
  uebernommenesMarkenprofil,
} from "../../rechnungen/index.ts";
import { hasScope } from "../../mcp/index.ts";
import { abfangen, created } from "../delivery-notes.ts";
import { fail, notFound, validate, type ApiRequest, type ApiResult } from "../http.ts";
import { QUOTE_NOT_FOUND } from "../quotes.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas } from "../schemas.ts";

/*
 * Lieferschein aus einem Angebot. Gibt es zum Angebot schon eine Auftragsbestätigung, gehört der Lieferschein zu ihr, damit
 * die offenen Mengen stimmen; sonst entsteht ein freier Entwurf mit den gewählten Positionen des Angebots.
 */

const fromQuoteSchema = z
  .strictObject({
    issueDate: z.iso.date().optional().describe("Datum des Lieferscheins, ohne Angabe heute"),
    deliveryDate: z.iso.date().optional().describe("Lieferdatum, ohne Angabe das Leistungsdatum des Angebots, sonst das Datum des Lieferscheins"),
    intro: deliveryNoteDraftSchema.shape.intro.describe("Kopftext über den Positionen, ohne Angabe der Standardtext"),
    note: z.string().max(2000).optional().describe("Schlusstext, ohne Angabe der Standardtext"),
    title: deliveryNoteDraftSchema.shape.title.describe("Eigener Titel statt „Lieferschein“, etwa Leistungsnachweis"),
    externalSource: externalReferenceSchema.shape.externalSource.optional(),
    externalId: externalReferenceSchema.shape.externalId.optional(),
  })
  .refine((body) => (body.externalSource === undefined) === (body.externalId === undefined), {
    path: ["externalId"],
    message: "externalSource und externalId müssen gemeinsam angegeben werden.",
  })
  .register(requestSchemas, { id: "DeliveryNoteFromQuote" });

const problem = (quote: { status: string; decision: string | null; replacedBy: string | null }) => {
  if (quote.status !== "final") return "Das Angebot ist ein Entwurf. Schreib es zuerst fest.";
  if (quote.replacedBy) return `Das Angebot ist durch ${quote.replacedBy} ersetzt.`;
  return quote.decision === "abgelehnt" ? "Das Angebot ist abgelehnt." : null;
};

async function fromQuote(request: ApiRequest): Promise<ApiResult> {
  const input = validate(fromQuoteSchema, request.body ?? {});
  if ("failure" in input) return input.failure;
  // Der Lieferschein zeigt Kunde und Positionen des Angebots; anlegen darf ihn darum nur, wer Angebote lesen darf
  if (!hasScope(request.scopes, "angebote:lesen")) return fail("forbidden", "Dafür fehlt diesem Token auch das Recht „angebote:lesen“.");
  const found = await getQuote(request.params.id!);
  if (!found) return notFound(QUOTE_NOT_FOUND);
  const { quote, lines, choices } = found;
  const absage = problem(quote);
  if (absage) return fail("conflict", absage);
  const { externalSource, externalId, issueDate, deliveryDate, intro, note, title } = input.data;
  const reference = externalSource && externalId ? { externalSource, externalId } : undefined;
  const confirmations = await orderConfirmationsForQuote(quote.id);
  if (confirmations.length > 1) {
    return fail("conflict", `Zum Angebot gibt es ${confirmations.length} Auftragsbestätigungen. Leg den Lieferschein mit orderConfirmationId an.`);
  }
  const angaben = { issueDate, deliveryDate, intro, note, title };
  const [confirmation] = confirmations;
  // Laufende Leistungen werden nicht geliefert, sie stehen auf der wiederkehrenden Rechnung
  const positionen = chosenLines(lines, choices).filter((line) => !line.recurring);
  if (!confirmation && positionen.length === 0) return fail("conflict", "Im Angebot steht nichts, was sich liefern lässt.");
  return abfangen(async () => {
    const draft = confirmation
      ? await createDeliveryNoteDraft(request.actor, confirmation.id, request.today, angaben, reference)
      : await createFreeDeliveryNoteDraft(
          request.actor,
          request.today,
          {
            ...(issueDate ? { issueDate } : {}),
            ...(intro === undefined ? {} : { intro }),
            ...(note === undefined ? {} : { note }),
            title,
            // Wie in der App: das Profil des Angebots, und ist es gelöscht, das Standardprofil
            letterheadProfileId: (await uebernommenesMarkenprofil(db, quote)) ?? null,
            deliveryDate: deliveryDate ?? quote.serviceTo ?? quote.serviceFrom ?? issueDate ?? request.today,
            contactId: quote.contactId,
            deliveryAddress: quote.deliveryAddress,
            lines: positionen.map((line) => ({
              description: line.description,
              detail: line.detail,
              itemNumber: line.itemNumber,
              quantity: line.quantity,
              unit: line.unit,
            })),
          },
          reference,
        );
    return created(draft.id, request, draft.created ? 201 : 200);
  });
}

export const LIEFERSCHEIN_ROUTES: ApiRoute[] = [
  {
    method: "POST",
    path: "/angebote/{id}/lieferschein",
    scope: "lieferscheine:entwuerfe",
    tag: "Lieferscheine",
    summary: "Lieferscheinentwurf aus einem Angebot",
    description:
      "Zu einem festgeschriebenen Angebot, das nicht abgelehnt ist: die Positionen samt der gewählten optionalen, der Kunde und seine Lieferanschrift. " +
      "Gibt es genau eine Auftragsbestätigung zum Angebot, gehört der Lieferschein zu ihr und nimmt ihre offenen Mengen. Mit derselben externen Referenz kommt der vorhandene. " +
      "Braucht zusätzlich angebote:lesen.",
    requestBody: "DeliveryNoteFromQuote",
    responses: {
      201: { schema: "DeliveryNote", description: "Entwurf angelegt" },
      200: { schema: "DeliveryNote", description: "Vorhandener Lieferschein zu dieser Referenz" },
    },
    errors: {
      403: "Dem Token fehlt lieferscheine:entwuerfe oder angebote:lesen",
      409: "Das Angebot ist Entwurf, abgelehnt oder ersetzt, oder es gibt mehrere Auftragsbestätigungen dazu",
    },
    handler: fromQuote,
  },
];
