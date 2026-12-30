import { readBodyLimited } from "../../../body-limit.ts";
import { reportInternalError, userMessage } from "../../../errors.ts";
import { nurLeseHinweis } from "../../../nur-lesen.ts";
import { rateLimited } from "../../mcp/index.ts";
import { UPLOAD_LIMIT } from "../http.ts";
import { LINK_UNGUELTIG, linkId, ueberLinkHochladen, UploadLinkUngueltigError, uploadLinkStand } from "./upload-links.ts";

/*
 * Schnittstelle der öffentlichen Seite /hochladen. Das Token steht hinter dem # der Adresse, die Seite schickt es als
 * Kopfzeile: So landet es weder in Zugriffsprotokollen noch im Referer, und eine fremde Seite kann es nicht mitschicken.
 * Ohne echtes Token antwortet sie immer gleich, ohne die Datenbank zu fragen.
 */

export const TOKEN_KOPF = "x-upload-token";
/** Anfragen je Link und Minute: eine je Datei und das Nachsehen */
const JE_MINUTE = 40;

const antwort = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const fehler = (meldung: string, status: number) => antwort({ fehler: meldung }, status);

async function datei(request: Request): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const type = request.headers.get("content-type") ?? "";
  const bytes = await readBodyLimited(request, UPLOAD_LIMIT);
  if (!bytes) return null;
  const form = await new Response(bytes, { headers: { "content-type": type } }).formData().catch(() => null);
  const feld = form?.get("datei");
  return feld instanceof File ? { bytes: new Uint8Array(await feld.arrayBuffer()), filename: feld.name || "beleg" } : null;
}

async function mitLink(request: Request, arbeit: (id: string) => Promise<Response>): Promise<Response> {
  const id = linkId(request.headers.get(TOKEN_KOPF) ?? "");
  if (!id) return fehler(LINK_UNGUELTIG, 404);
  if (rateLimited(`upload:${id}`, Date.now(), 1, JE_MINUTE)) return fehler("Zu viele Anfragen, bitte kurz warten.", 429);
  try {
    return await arbeit(id);
  } catch (error) {
    if (error instanceof UploadLinkUngueltigError) return fehler(error.message, 404);
    const meldung = userMessage(error);
    return meldung === undefined ? fehler(reportInternalError("Hochladen über einen Link", error), 500) : fehler(meldung, 422);
  }
}

export const uploadStandAnfrage = (request: Request) =>
  mitLink(request, async (id) => {
    const stand = await uploadLinkStand(id);
    return stand ? antwort(stand) : fehler(LINK_UNGUELTIG, 404);
  });

export const uploadAnfrage = (request: Request) =>
  mitLink(request, async (id) => {
    const hinweis = nurLeseHinweis();
    if (hinweis) return fehler(hinweis, 403);
    // Vor dem Lesen der Datei: Ein abgelaufener Link füllt keinen Speicher
    if (!(await uploadLinkStand(id))) return fehler(LINK_UNGUELTIG, 404);
    const empfangen = await datei(request);
    return empfangen ? antwort(await ueberLinkHochladen(id, empfangen), 201) : fehler("Keine Datei oder größer als 20 MB.", 422);
  });
