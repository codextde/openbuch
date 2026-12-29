import { UNITS } from "@haben/core";
import { z } from "zod";
import { hasScope } from "../../mcp/index.ts";
import { createUnit, listUnits } from "../../stammdaten/index.ts";
import { fail, type ApiRequest, type Handler } from "../http.ts";

/** Feld der Eingaben mit Positionen oder einer Einheit; die Anlage selbst macht mitNeuenEinheiten */
export const createUnits = z
  .boolean()
  .optional()
  .describe(
    "true: Einheiten, die OpenBuch noch nicht kennt, als eigene Einheit mit dem Code C62 (Stück) anlegen; braucht zusätzlich stammdaten:schreiben. Fehlt = ein Artikel wird abgelehnt, ein Beleg erst beim Festschreiben",
  );

const istObjekt = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Alle Einheiten der Eingabe: am Artikel selbst oder an seinen Positionen */
function genannteEinheiten(body: Record<string, unknown>): string[] {
  const zeilen = Array.isArray(body.lines) ? body.lines.filter(istObjekt) : [];
  const namen = [body, ...zeilen].flatMap(({ unit }) => (typeof unit === "string" && unit.trim() ? [unit.trim()] : []));
  return [...new Set(namen)];
}

/** Legt vor dem eigentlichen Aufruf fehlende Einheiten an, wenn die Eingabe es mit `createUnits` verlangt */
export function mitNeuenEinheiten(handler: Handler): Handler {
  return async (request: ApiRequest) => {
    if (!istObjekt(request.body) || typeof request.body.createUnits !== "boolean") return handler(request);
    const { createUnits: anlegen, ...body } = request.body;
    if (!anlegen) return handler({ ...request, body });
    if (!hasScope(request.scopes, "stammdaten:schreiben")) {
      return fail("forbidden", "Für createUnits fehlt diesem Token das Recht „stammdaten:schreiben“.");
    }
    const bekannt = new Set([...Object.keys(UNITS), ...(await listUnits()).map((unit) => unit.label)]);
    for (const label of genannteEinheiten(body)) if (!bekannt.has(label)) await createUnit(request.actor, { label, code: "C62" });
    return handler({ ...request, body });
  };
}
