import { createHash } from "node:crypto";
import type { z } from "zod";
import { McpError, type WriteToolContext } from "../../mcp/index.ts";
import { type ApiRequest, type ApiResult, validate } from "../http.ts";
import { apiRequest } from "../ki-entwuerfe.ts";
import { feldName } from "../ki-entwuerfe-eingabe.ts";
import { API_ROUTES } from "../routes.ts";
import type { errorSchema } from "../schemas.ts";
import { einmalig, istUnbekannt } from "./wiederholung.ts";

/*
 * Aufruf der REST-API aus einem Werkzeug für KI-Assistenten: derselbe Handler mit denselben Prüfungen, dieselbe Spur im
 * Änderungsprotokoll. Das Recht prüft das Werkzeug mit seinem eigenen scope, eine Ablehnung wird zur Meldung an den Assistenten.
 */

type Felder = Pick<ApiRequest, "body"> & Partial<Pick<ApiRequest, "params" | "reference">>;
/** Feld der REST-API → Name im Werkzeug, für die Meldungen */
export type Namen = Readonly<Record<string, string>>;

function meldung({ code, message, issues }: z.output<typeof errorSchema>["error"], namen: Namen): string {
  if (code !== "validation_failed" || !issues) return message;
  return issues.map(({ path, message: grund }) => (path ? `${namen[path] ?? feldName(path)}: ${grund}` : grund)).join("; ");
}

const ablehnen = (result: ApiResult, namen: Namen) => new McpError(meldung((result as { body: z.output<typeof errorSchema> }).body.error, namen));

/** Geprüfte Eingabe, wo kein Endpunkt sie prüft */
export function pruefe<T extends z.ZodType>(schema: T, value: unknown, namen: Namen = {}): z.output<T> {
  const result = validate(schema, value);
  if ("failure" in result) throw ablehnen(result.failure, namen);
  return result.data;
}

/**
 * Führt etwa „POST /kontakte“ aus und liefert den Body der Antwort; `neu`, wenn dabei etwas entstanden ist. Mit `einmal` gilt
 * dieselbe Kennung als derselbe Aufruf; `vorher` prüft nur beim ersten und bricht mit einem McpError ab.
 */
export async function rufe<Antwort>(
  context: WriteToolContext,
  route: string,
  felder: Felder,
  { namen = {}, einmal, vorher }: { namen?: Namen; einmal?: string; vorher?: () => Promise<unknown> } = {},
): Promise<{ antwort: Antwort; neu: boolean }> {
  const handler = API_ROUTES.find((r) => `${r.method} ${r.path}` === route)?.handler;
  if (!handler) throw new Error(`Endpunkt ${route} fehlt`);
  const run = async () => {
    await vorher?.();
    return handler(apiRequest(context, felder));
  };
  const result: ApiResult = einmal ? await einmalJeKennung(context, route, einmal, run) : await run();
  if (result instanceof Response || result.status >= 400) throw ablehnen(result, namen);
  return { antwort: result.body as Antwort, neu: result.status === 201 && !result.headers?.["Idempotency-Replayed"] };
}

/** Dieselbe Kennung liefert einen Tag lang die erste Antwort, auch mit anderen Angaben: Clients wiederholen einen Aufruf nach einem Abbruch */
async function einmalJeKennung({ access }: WriteToolContext, route: string, kennung: string, run: () => Promise<ApiResult>): Promise<ApiResult> {
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  const result = await einmalig({ tokenId: access.tokenId, schluessel: `mcp:${hash(`${route}\n${kennung}`)}`, anfrage: hash(route) }, run);
  if (!(result instanceof Response) && result.status === 409 && result.headers?.["Retry-After"]) {
    throw new McpError("Derselbe Aufruf läuft gerade noch. Warte einen Moment und sieh nach, ob der Eintrag schon da ist.");
  }
  if (istUnbekannt(result))
    throw new McpError("Der erste Aufruf mit dieser Kennung ist abgebrochen. Sieh nach, ob der Eintrag schon da ist; fehlt er, nimm eine neue Kennung.");
  return result;
}
