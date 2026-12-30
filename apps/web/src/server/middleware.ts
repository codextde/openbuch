import { nurLeseHinweis } from "./nur-lesen.ts";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { SSO_VORAB_HEADER, SSO_VORAB_VALUE } from "../lib/sso-vorab.ts";
import { ReadOnlyError, runReadOnly } from "./db/actor.ts";
import { clientError, reportInternalError, userClientError } from "./errors.ts";
import { withLogComponent } from "./log-kontext.ts";
import { NICHT_ANGEMELDET } from "../lib/anmeldestatus.ts";
import { RECHT_FEHLT } from "../openbuch/rechte/freigabe.ts";
import { fuerFunktion } from "./rechte/konto.ts";
import { mitSicht, sichtVon } from "./rechte/sicht.ts";
import { angemeldetePerson, sessionUser, type Zugriff } from "./rollen.ts";
import { ssoSitzungAbgelaufen } from "./sso-policy.ts";

class UnauthorizedError extends Error {}
class ForbiddenError extends Error {}
const VERKAUF_GESPERRT = "Das darf dein Zugang nicht.";

/**
 * Übersetzt jeden Fehler aus Validator, Handler oder Sitzungsprüfung für den Browser:
 * Fachfehler und Eingabefehler mit ihrer Meldung, alles andere nur als „Interner Fehler“ mit der Fehler-ID der Zeile im Log.
 */
function toClientError(error: unknown): unknown {
  if (isRedirect(error) || isNotFound(error)) return error;
  if (error instanceof UnauthorizedError) {
    setResponseStatus(401);
    return clientError(NICHT_ANGEMELDET);
  }
  if (error instanceof ForbiddenError || error instanceof ReadOnlyError) {
    setResponseStatus(403);
    return clientError(
      nurLeseHinweis() ??
        ([VERKAUF_GESPERRT, RECHT_FEHLT].includes(error.message) ? error.message : "Das darf nur der Inhaber. Die Steuerberatung hat nur Lesezugriff."),
    );
  }
  const fachfehler = userClientError(error);
  if (fachfehler) return fachfehler;
  return clientError(reportInternalError("Unerwarteter Fehler in einer Server Function", error));
}

/**
 * Sitzung und Rolle prüfen, dann den Handler ausführen. Für die Steuerberatung oder bei gesperrter Instanz läuft er in `runReadOnly`: Jede Transaktion
 * mit Audit-Akteur wird dann abgelehnt, auch wenn eine lesende Funktion aus Versehen etwas schreibt.
 */
function withAccess(zugriff: Zugriff) {
  return createMiddleware({ type: "function" }).server(({ next, method, serverFnMeta }) =>
    // Jede Logzeile der Server Function trägt den Bereich server (log-kontext.ts), auch die eines unerwarteten Fehlers
    withLogComponent("server", async () => {
      try {
        const headers = getRequestHeaders();
        const angemeldet = await sessionUser(headers);
        if (!angemeldet) {
          if (ssoSitzungAbgelaufen(headers, false)) setResponseHeader(SSO_VORAB_HEADER, SSO_VORAB_VALUE);
          throw new UnauthorizedError();
        }
        const user = fuerFunktion(angemeldet, zugriff, serverFnMeta, method);
        if (!user) throw new ForbiddenError({ vertrieb: VERKAUF_GESPERRT, mitarbeiter: RECHT_FEHLT }[angemeldet.role as string]);
        // Vor dem Handler stoppen, auch wenn er nur eine Mail verschickt oder eine Datei speichert.
        const gesperrt = nurLeseHinweis() !== null;
        if (gesperrt && method !== "GET") throw new ReadOnlyError();
        const run = () => mitSicht(sichtVon(user), () => next({ context: { user } }));
        return await (!user.nurLesen && !gesperrt ? run() : runReadOnly(run));
      } catch (error) {
        throw toClientError(error);
      }
    }),
  );
}

/**
 * Vorgabe für jede Serverfunktion mit Daten: nur der Inhaber. Validator und Handler laufen innerhalb von `next()`.
 * Was die Steuerberatung auch sehen darf, nimmt stattdessen `readMiddleware`.
 */
export const authMiddleware = withAccess("inhaber");

/**
 * Nur für lesende GET-Funktionen, die die Steuerberatung braucht (Auswertungen, Journal, Konten, Belege, Rechnungen,
 * Export). `rollen.test.ts` prüft, dass sie nur an GET hängt, und führt die Liste dieser Funktionen.
 */
export const readMiddleware = withAccess("lesen");

/** Angebote, Rechnungsentwürfe, Kunden, Artikel, Zeiteinträge: Inhaber und „vertrieb“ (#607), auch schreibend */
export const verkaufMiddleware = withAccess("verkauf");

/** Wie `readMiddleware`, dazu „vertrieb“: nur GET. Der Handler muss Zahlungsdaten für „vertrieb“ selbst weglassen. */
export const verkaufLesenMiddleware = withAccess("verkauf-lesen");

/** Für die Seiten ohne Firma (functions/firmen.ts): Angemeldet genügt, die Rechte je Firma prüft der Handler in deren Datenbank */
export const firmenMiddleware = createMiddleware({ type: "function" }).server(({ next, method }) =>
  withLogComponent("server", async () => {
    try {
      const person = await angemeldetePerson(getRequestHeaders());
      if (!person) throw new UnauthorizedError();
      const gesperrt = nurLeseHinweis() !== null;
      if (gesperrt && method !== "GET") throw new ReadOnlyError();
      const run = () => next({ context: { person } });
      return await (gesperrt ? runReadOnly(run) : run());
    } catch (error) {
      throw toClientError(error);
    }
  }),
);
