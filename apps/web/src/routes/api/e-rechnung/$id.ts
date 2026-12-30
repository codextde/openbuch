import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse, xmlDownloadResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { eRechnungXmlDatei, pruefbericht } from "../../../server/modules/belege/index.ts";

const nichtGefunden = () => new Response("Nicht gefunden", { status: 404 });

/** Teile einer eingegangenen E-Rechnung: das XML allein oder der Prüfbericht als PDF (`?bericht`) */
export const Route = createFileRoute("/api/e-rechnung/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ request, params }) => {
        const id = z.uuid().safeParse(params.id);
        if (!id.success) return nichtGefunden();
        if (new URL(request.url).searchParams.has("bericht")) {
          const bericht = await pruefbericht(id.data);
          return bericht ? fileResponse(bericht.pdf, { mimeType: "application/pdf", filename: bericht.filename }, false) : nichtGefunden();
        }
        const datei = await eRechnungXmlDatei(id.data);
        return datei ? xmlDownloadResponse(datei.xml, datei.filename) : nichtGefunden();
      }),
    },
  },
});
