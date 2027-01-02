import { reportInternalError, userMessage } from "../../errors.ts";
import { withLogComponent } from "../../log-kontext.ts";
import { mitSicht, sichtVon } from "../../rechte/sicht.ts";
import type { AppRecht } from "../../../openbuch/app/vertrag.ts";
import type { AppVerbindung } from "../../app-geraete.ts";
import { authenticateApp, rateLimited } from "../mcp/index.ts";

/* Anmeldung und Antworten der Schnittstelle unter /api/app/; Fehler in derselben Form wie an der REST-API (docs/api-grundlagen.md) */

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export const fehler = (status: number, code: string, message: string, headers?: Record<string, string>): Response =>
  json({ error: { code, message } }, status, headers);

export const ungueltig = (path: string, message: string): Response => json({ error: { code: "validation_failed", message, issues: [{ path, message }] } }, 400);

export const zuViele = (): Response => fehler(429, "rate_limited", "Zu viele Anfragen, bitte kurz warten.", { "Retry-After": "60" });
const nichtVerbunden = (): Response => fehler(401, "unauthorized", "Dieses Gerät ist nicht mehr verbunden.", { "WWW-Authenticate": "Bearer" });
export const ausgeschaltet = (): Response => fehler(403, "forbidden", "Ein Inhaber hat die OpenBuch-App ausgeschaltet.");

/** Führt `work` aus und meldet Unerwartetes nur ins Log */
export const geschuetzt = (work: () => Promise<Response>): Promise<Response> =>
  withLogComponent("app", async () => {
    try {
      return await work();
    } catch (error) {
      const message = userMessage(error);
      if (message !== undefined) return fehler(422, "unprocessable", message);
      return fehler(500, "internal_error", reportInternalError("Unerwarteter Fehler in der Schnittstelle der App", error));
    }
  });

type AppZugang = NonNullable<Awaited<ReturnType<typeof authenticateApp>>>;

/** Nur mit gültigem Token; auch ausgeschaltet, damit sich ein Gerät immer abmelden kann */
export const mitToken = (request: Request, work: (zugang: AppZugang) => Promise<Response>): Promise<Response> =>
  geschuetzt(async () => {
    const zugang = await authenticateApp(request);
    if (!zugang) return nichtVerbunden();
    return rateLimited(zugang.id) ? zuViele() : work(zugang);
  });

/** Dazu mit dem Recht, das die Person gerade hat; `work` läuft mit ihrer Sicht, wie eine Seite, die sie selbst öffnet */
export const mitRecht = (request: Request, recht: AppRecht | null, work: (verbindung: AppVerbindung) => Promise<Response>): Promise<Response> =>
  mitToken(request, async ({ verbindung, rechte }) => {
    if (!verbindung) return ausgeschaltet();
    if (recht && !rechte.includes(recht)) return fehler(403, "forbidden", "Das darf dein Zugang nicht. Ein Inhaber kann es dir erlauben.");
    return mitSicht(sichtVon(verbindung.person), () => work(verbindung));
  });
