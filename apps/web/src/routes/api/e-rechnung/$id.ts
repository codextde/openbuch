import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse, xmlDownloadResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { eRechnungAnhang, eRechnungXmlDatei, pruefbericht } from "../../../server/modules/belege/index.ts";

const nichtGefunden = () => new Response("Nicht gefunden", { status: 404 });

/** Teile einer eingegangenen E-Rechnung: das XML allein, der Prüfbericht als PDF (`?bericht`) oder ein Anhang (`?anhang=0`) */
export const Route = createFileRoute("/api/e-rechnung/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ request, params }) => {
        const id = z.uuid().safeParse(params.id);
        if (!id.success) return nichtGefunden();
        const suche = new URL(request.url).searchParams;
        if (suche.has("bericht")) {
          const bericht = await pruefbericht(id.data);
          return bericht ? fileResponse(bericht.pdf, { mimeType: "application/pdf", filename: bericht.filename }, false) : nichtGefunden();
        }
        if (suche.has("anhang")) {
          const platz = z.coerce.number().int().min(0).max(999).safeParse(suche.get("anhang"));
          const anhang = platz.success ? await eRechnungAnhang(id.data, platz.data) : null;
          // Fremde Datei: immer als Download, nie im Fenster von OpenBuch geöffnet
          return anhang ? fileResponse(anhang.bytes, anhang, true) : nichtGefunden();
        }
        const datei = await eRechnungXmlDatei(id.data);
        return datei ? xmlDownloadResponse(datei.xml, datei.filename) : nichtGefunden();
      }),
    },
  },
});
