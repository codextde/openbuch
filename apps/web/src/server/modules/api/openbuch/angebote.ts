import { z } from "zod";
import { deliverSoon } from "../../ablage/index.ts";
import { finalizeQuote, getQuote, KI_ASSISTENT_QUELLE, quoteIssues, setQuoteDecision, withDraftVersion } from "../../rechnungen/index.ts";
import { fail, notFound, validate, type ApiRequest, type ApiResult } from "../http.ts";
import { QUOTE_NOT_FOUND, respondWith } from "../quotes.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas } from "../schemas.ts";

/* Angebot festschreiben und die Antwort des Kunden eintragen, etwa aus einem Shop oder einer eigenen Annahmeseite. */

const finalizeSchema = z.strictObject({}).register(requestSchemas, { id: "QuoteFinalize" });

const decisionSchema = z
  .strictObject({
    decision: z.enum(["angenommen", "abgelehnt"]).nullable().describe("Antwort des Kunden; null nimmt sie zurück"),
    choices: z
      .array(z.number().int().min(1).max(500))
      .max(500)
      .optional()
      .describe("Mit angenommen: Nummern der gewählten optionalen Positionen und Alternativen; ohne Angabe bleibt die Auswahl"),
  })
  .refine((body) => body.choices === undefined || body.decision === "angenommen", {
    path: ["choices"],
    message: "Eine Auswahl gibt es nur zusammen mit „angenommen“.",
  })
  .register(requestSchemas, { id: "QuoteDecision" });

async function finalize(request: ApiRequest): Promise<ApiResult> {
  const input = validate(finalizeSchema, request.body ?? {});
  if ("failure" in input) return input.failure;
  const id = request.params.id!;
  const { version, result: found } = await withDraftVersion("angebot", id, () => getQuote(id));
  if (!found || !version) return notFound(QUOTE_NOT_FOUND);
  // Wiederholt nach einer abgerissenen Antwort: Das Angebot kommt unverändert zurück, eine zweite Nummer gibt es nicht
  if (found.quote.status === "final") return respondWith(id, request);
  if (found.quote.externalSource === KI_ASSISTENT_QUELLE)
    return fail("unprocessable", "Entwürfe eines KI-Assistenten schreibt nur ein Mensch in OpenBuch fest.");
  const issues = await quoteIssues(id);
  if (issues.length > 0) {
    return fail("unprocessable", `Noch nicht bereit: ${issues.join(", ")}.`, { issues: issues.map((message) => ({ path: "", message })) });
  }
  await finalizeQuote(request.actor, id, version).catch(async (error: unknown) => {
    if ((await getQuote(id))?.quote.status !== "final") throw error;
  });
  deliverSoon();
  return respondWith(id, request);
}

async function decide(request: ApiRequest): Promise<ApiResult> {
  const input = validate(decisionSchema, request.body);
  if ("failure" in input) return input.failure;
  const id = request.params.id!;
  if (!(await getQuote(id))) return notFound(QUOTE_NOT_FOUND);
  await setQuoteDecision(request.actor, id, input.data.decision, input.data.choices ?? null);
  return respondWith(id, request);
}

const scope = "angebote:festschreiben" as const;
const tag = "Angebote" as const;

export const ANGEBOT_ROUTES: ApiRoute[] = [
  {
    method: "POST",
    path: "/angebote/{id}/festschreiben",
    scope,
    tag,
    summary: "Angebotsentwurf festschreiben",
    description:
      "OpenBuch vergibt die Nummer und erzeugt das PDF; gebucht und versendet wird nichts. Idempotent: Ein festgeschriebenes Angebot kommt unverändert zurück.",
    requestBody: "QuoteFinalize",
    responses: { 200: { schema: "Quote", description: "Festgeschrieben (oder schon festgeschrieben)" } },
    errors: { 422: "Nicht bereit; issues nennt die Hinweise wie im Editor, der Entwurf bleibt unverändert" },
    handler: finalize,
  },
  {
    method: "POST",
    path: "/angebote/{id}/antwort",
    scope,
    tag,
    summary: "Antwort des Kunden eintragen",
    description:
      "Trägt an einem festgeschriebenen Angebot ein, ob der Kunde angenommen oder abgelehnt hat, bei optionalen Positionen samt seiner Auswahl. " +
      "Danach geht es mit der Auftragsbestätigung, dem Lieferschein oder der Rechnung aus dem Angebot weiter.",
    requestBody: "QuoteDecision",
    responses: { 200: { schema: "Quote", description: "Das Angebot mit der Antwort" } },
    errors: { 422: "Das Angebot ist ein Entwurf, ersetzt oder schon abgerechnet, oder die Auswahl passt nicht zu seinen Positionen" },
    handler: decide,
  },
];
