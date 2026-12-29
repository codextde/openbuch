import { createFileRoute } from "@tanstack/react-router";
import { withActor } from "../../../server/db/actor.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { type DocumentLink, GRENZE_DATEI, GRENZE_VERLAUF, linkEvent, versuchZaehlen } from "../../../server/modules/kundenlinks/index.ts";
import { freigabe, PORTAL_ACTOR, portalDatei } from "../../../server/modules/kundenportal/index.ts";
import { nurLeseHinweis } from "../../../server/nur-lesen.ts";

/** Ein Eintrag je Datei und Stunde: Der Verlauf lässt sich nicht löschen und wüchse sonst mit jedem Aufruf */
async function vermerken({ id }: DocumentLink, key: string, filename: string): Promise<void> {
  if (nurLeseHinweis() || !(await versuchZaehlen(GRENZE_VERLAUF, `${id}:${key}`))) return;
  await withActor(PORTAL_ACTOR, (tx) => linkEvent(tx, id, "heruntergeladen", filename));
}

/** Dateien hinter einem geöffneten Kundenlink: PDF, E-Rechnung, Anhänge, Rechtstexte, Logo; mit ?download als Datei */
export const Route = createFileRoute("/api/k/$token/datei/$key")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const zugang = await freigabe(request.headers, params.token);
        if (zugang.art === "offen" && !(await versuchZaehlen(GRENZE_DATEI, zugang.link.id))) return new Response("Zu viele Anfragen", { status: 429 });
        const datei = zugang.art === "offen" ? await portalDatei(zugang.link, params.key) : null;
        if (zugang.art !== "offen" || !datei) return new Response("Nicht gefunden", { status: 404 });
        const download = new URL(request.url).searchParams.has("download");
        if (download) await vermerken(zugang.link, params.key, datei.filename);
        return fileResponse(datei.bytes, datei, download);
      },
    },
  },
});
