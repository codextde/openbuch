import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { offenePostenSuche } from "../../../lib/offene-posten-auswahl.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { offenePostenDatei } from "../../../server/modules/auswertungen/index.ts";
import { today } from "../../../server/today.ts";

/** Offene-Posten-Liste als Datei: /api/auswertungen/offene-posten/csv oder /pdf mit derselben Abfrage wie die Seite */
export const Route = createFileRoute("/api/auswertungen/offene-posten/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const suche = offenePostenSuche.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!format.success || !suche.success) return new Response("Nicht gefunden", { status: 404 });
        const datei = await offenePostenDatei(format.data, suche.data, today());
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
