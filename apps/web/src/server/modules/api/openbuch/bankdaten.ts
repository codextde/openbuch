import { hasScope, type TokenScope } from "../../mcp/index.ts";
import { fail, type ApiRequest, type ApiResult } from "../http.ts";

/*
 * Bankverbindung und Steuernummer eines Kontakts über die REST-API, nur mit kontakte:bankdaten: An die bevorzugte IBAN
 * überweist OpenBuch. Wer sie ändern darf, lenkt die nächste Zahlung an diesen Lieferanten um.
 */

const FELDER = ["iban", "bankverbindungen", "steuernummer"] as const;
type Bankfeld = (typeof FELDER)[number];

const darf = (scopes: readonly TokenScope[]) => hasScope(scopes, "kontakte:bankdaten");

/** Ohne das Recht null statt der Angabe; leer hieße, der Kontakt hat keine */
export const verdeckt = <T extends Record<Bankfeld, unknown>>(kontakt: T, scopes: readonly TokenScope[]) =>
  darf(scopes) ? kontakt : { ...kontakt, iban: null, bankverbindungen: null, steuernummer: null };

const leer = (wert: unknown) => wert === "" || wert === null || (Array.isArray(wert) && wert.length === 0);

/** Absage, wenn der Body solche Angaben nennt und das Recht fehlt; beim Anlegen ändert eine leere nichts, beim Ändern löscht sie */
export function bankdatenAbsage({ body, scopes }: ApiRequest, neu = false): ApiResult | null {
  const angaben = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const genannt = FELDER.filter((feld) => feld in angaben && !(neu && leer(angaben[feld])));
  if (genannt.length === 0 || darf(scopes)) return null;
  return fail("forbidden", `Für ${genannt.join(", ")} fehlt diesem Token das Recht „kontakte:bankdaten“.`);
}
