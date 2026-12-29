import { createFileRoute } from "@tanstack/react-router";
import { withActor } from "../../../server/db/actor.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { linkEvent } from "../../../server/modules/kundenlinks/index.ts";
import { freigabe, PORTAL_ACTOR, portalDatei } from "../../../server/modules/kundenportal/index.ts";
import { nurLeseHinweis } from "../../../server/nur-lesen.ts";

/** Dateien hinter einem geöffneten Kundenlink: PDF, E-Rechnung, Anhänge, Rechtstexte, Logo; mit ?download als Datei */
export const Route = createFileRoute("/api/k/$token/datei/$key")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const zugang = await freigabe(request.headers, params.token);
        const datei = zugang.art === "offen" ? await portalDatei(zugang.link, params.key) : null;
        if (zugang.art !== "offen" || !datei) return new Response("Nicht gefunden", { status: 404 });
        const download = new URL(request.url).searchParams.has("download");
        if (download && !nurLeseHinweis()) await withActor(PORTAL_ACTOR, (tx) => linkEvent(tx, zugang.link.id, "heruntergeladen", datei.filename));
        return fileResponse(datei.bytes, datei, download);
      },
    },
  },
});
