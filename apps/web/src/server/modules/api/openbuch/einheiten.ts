import { UNITS, unitLabelIssues } from "@haben/core";
import { z } from "zod";
import { hasScope } from "../../mcp/index.ts";
import { createUnit, listUnits, unbekannteEinheitenAnlegen } from "../../stammdaten/index.ts";
import { fail, type ApiRequest, type Handler } from "../http.ts";

/** Feld der Eingaben mit Positionen oder einer Einheit; die Anlage selbst macht mitNeuenEinheiten */
export const createUnits = z
  .boolean()
  .optional()
  .describe(
    "true: Einheiten, die OpenBuch noch nicht kennt, als eigene Einheit mit dem Code C62 (Stück) anlegen; braucht zusätzlich stammdaten:schreiben. Fehlt = ein Artikel wird abgelehnt, ein Beleg erst beim Festschreiben",
  );

const istObjekt = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Alle Einheiten einer Eingabe oder Antwort: am Artikel selbst oder an seinen Positionen */
function genannteEinheiten(body: Record<string, unknown>): string[] {
  const zeilen = Array.isArray(body.lines) ? body.lines.filter(istObjekt) : [];
  const namen = [body, ...zeilen].flatMap(({ unit }) => (typeof unit === "string" && unit.trim() ? [unit.trim()] : []));
  return [...new Set(namen)];
}

const fehlende = (body: Record<string, unknown>, vorhanden: readonly string[]) =>
  genannteEinheiten(body).filter((label) => !Object.hasOwn(UNITS, label) && !vorhanden.includes(label));

/**
 * Legt fehlende Einheiten an, wenn die Eingabe es mit `createUnits` verlangt. Nur mit dem, was wirklich entsteht: Ein Artikel
 * bringt sie in seiner eigenen Transaktion mit, ein Entwurf nimmt jede Einheit an, und die fehlende folgt, wenn er steht.
 * Eine abgelehnte Anfrage hinterließe sonst Einheiten, und löschen lassen sie sich nicht.
 */
export function mitNeuenEinheiten(handler: Handler): Handler {
  return async (request: ApiRequest) => {
    if (!istObjekt(request.body) || typeof request.body.createUnits !== "boolean") return handler(request);
    const { createUnits: anlegen, ...body } = request.body;
    if (!anlegen) return handler({ ...request, body });
    if (!hasScope(request.scopes, "stammdaten:schreiben")) {
      return fail("forbidden", "Für createUnits fehlt diesem Token das Recht „stammdaten:schreiben“.");
    }
    const vorhanden = (await listUnits()).map((unit) => unit.label);
    const probleme = fehlende(body, vorhanden).flatMap((label) => unitLabelIssues(label, vorhanden));
    if (probleme.length > 0) return fail("unprocessable", `${probleme.join(" · ")}.`);
    const result = await unbekannteEinheitenAnlegen(() => handler({ ...request, body }));
    if (result instanceof Response || result.status >= 300 || !istObjekt(result.body)) return result;
    const jetzt = (await listUnits()).map((unit) => unit.label);
    for (const label of fehlende(result.body, jetzt)) await createUnit(request.actor, { label, code: "C62" });
    return result;
  };
}
